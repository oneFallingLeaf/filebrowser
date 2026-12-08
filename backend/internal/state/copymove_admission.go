package state

import (
	"io/fs"
	"os"
	"path/filepath"

	"github.com/gtsteffaniak/filebrowser/backend/internal/database/quota"
	"github.com/gtsteffaniak/filebrowser/backend/internal/database/users"
	"github.com/gtsteffaniak/filebrowser/backend/pkg/indexing"
)

// CopyMovePathSizes returns logical (accounted) and indexed byte sizes for a move/copy item.
func CopyMovePathSizes(sourceName, indexPath, realPath string, isDir bool) (logical int64, indexed int64, found bool) {
	idx := indexing.GetIndex(sourceName)
	if idx == nil || realPath == "" {
		sz, have := IndexedPathBytes(sourceName, indexPath, isDir)
		return sz, sz, have
	}
	if !isDir {
		st, err := os.Stat(realPath)
		if err != nil {
			sz, have := IndexedPathBytes(sourceName, indexPath, false)
			return sz, sz, have
		}
		logical = st.Size()
		if idx.Config.UseLogicalSize {
			indexed = logical
		} else {
			indexed = indexedFileDiskBytes(st.Size())
		}
		return logical, indexed, true
	}
	walkLogical, walkIndexed, walkErr := directoryUsageWalk(idx, realPath)
	if walkErr == nil {
		logical, indexed = walkLogical, walkIndexed
		found = true
	}
	if rollupIndexed, hasRollup := IndexedPathBytes(sourceName, indexPath, true); hasRollup {
		found = true
		if idx.Config.UseLogicalSize {
			if rollupIndexed > indexed {
				indexed = rollupIndexed
				logical = rollupIndexed
			}
		} else if rollupIndexed > indexed {
			indexed = rollupIndexed
		}
	}
	if !found && walkErr != nil {
		return 0, 0, false
	}
	return logical, indexed, found
}

func directoryUsageWalk(idx *indexing.Index, realDir string) (logical int64, indexed int64, err error) {
	err = filepath.WalkDir(realDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		info, statErr := d.Info()
		if statErr != nil {
			return statErr
		}
		logical += info.Size()
		if idx.Config.UseLogicalSize {
			indexed += info.Size()
		} else {
			indexed += indexedFileDiskBytes(info.Size())
		}
		return nil
	})
	return logical, indexed, err
}

func indexedFileDiskBytes(size int64) int64 {
	if size == 0 {
		return 0
	}
	if size < 4096 {
		return 4096
	}
	return ((size + 4095) / 4096) * 4096
}

func copyMoveChargeBytes(meter string, logicalSize, indexedSize int64) int64 {
	if meter == quota.MeterAccounted || !quota.IsIndexMeter(meter) {
		return logicalSize
	}
	return indexedSize
}

func overwriteBytesAtPath(sourceName, indexPath, realPath string, isDir bool, meter string) int64 {
	logical, indexed, ok := CopyMovePathSizes(sourceName, indexPath, realPath, isDir)
	if !ok {
		return 0
	}
	return copyMoveChargeBytes(meter, logical, indexed)
}

// BuildCopyMoveReserveChecks builds reserve checks for copy/move into toIndexPath.
func BuildCopyMoveReserveChecks(principal *users.User, sourceName, sourcePath, fromIndexPath, toIndexPath, action string, logicalSize, indexedSize, overwriteLogical, overwriteIndexed int64, shareHash string, shareLimit int64) []QuotaReserveCheck {
	principalID := principal.ID
	checks := []QuotaReserveCheck{}

	for _, fq := range ApplicableFolderQuotas(sourcePath, toIndexPath, principalID) {
		configured := configuredFolderMeter(fq)
		effective := quota.EffectiveMeter(configured, sourceName, fq.Path)
		itemSize := copyMoveChargeBytes(effective, logicalSize, indexedSize)
		overwrite := int64(0)
		if overwriteLogical > 0 || overwriteIndexed > 0 {
			overwrite = copyMoveChargeBytes(effective, overwriteLogical, overwriteIndexed)
		}
		delta := copyMoveItemDelta(action, fromIndexPath, fq.Path, itemSize, overwrite)
		if delta <= 0 {
			continue
		}
		used, _ := folderUsageForMeter(effective, sourceName, fq.Path, fq.ID)
		checks = append(checks, QuotaReserveCheck{
			QuotaID:    fq.ID,
			Kind:       "folder",
			Meter:      effective,
			LimitBytes: fq.LimitBytes,
			UsedBytes:  used,
			DeltaBytes: delta,
		})
	}

	for _, bs := range principal.BackendScopes {
		if bs.Path != sourcePath || bs.Quota == nil || bs.Quota.LimitBytes <= 0 {
			continue
		}
		sq := bs.Quota
		scopePath := scopeIndexPath(principal, sourceName)
		configured := sq.Meter
		if configured == "" {
			configured = quota.MeterIndexScope
		}
		effective := quota.EffectiveMeter(configured, sourceName, scopePath)
		itemSize := copyMoveChargeBytes(effective, logicalSize, indexedSize)
		overwrite := int64(0)
		if overwriteLogical > 0 || overwriteIndexed > 0 {
			overwrite = copyMoveChargeBytes(effective, overwriteLogical, overwriteIndexed)
		}
		delta := copyMoveItemDelta(action, fromIndexPath, scopePath, itemSize, overwrite)
		if delta <= 0 {
			continue
		}
		used, _ := scopeUsageForMeter(effective, principal, sourceName, scopePath, sq.ID)
		checks = append(checks, QuotaReserveCheck{
			QuotaID:    sq.ID,
			Kind:       "scope",
			Meter:      effective,
			LimitBytes: sq.LimitBytes,
			UsedBytes:  used,
			DeltaBytes: delta,
		})
	}

	if shareHash != "" && shareLimit > 0 {
		delta := logicalSize
		if overwriteLogical > 0 {
			delta = logicalSize - overwriteLogical
		}
		if delta > 0 {
			id := quota.ShareQuotaID(shareHash)
			used, _ := GetQuotaCounterSnapshot(id)
			checks = append(checks, QuotaReserveCheck{
				QuotaID:    id,
				Kind:       "share",
				Meter:      quota.MeterAccounted,
				LimitBytes: shareLimit,
				UsedBytes:  used,
				DeltaBytes: delta,
			})
		}
	}
	return checks
}

// ApplyCopyMoveSourceDebit frees accounted usage on quota roots the source leaves after a successful move/rename.
func ApplyCopyMoveSourceDebit(principal *users.User, sourceName, sourcePath, fromIndexPath, toIndexPath, action, shareHash string, logicalSize int64) error {
	if principal == nil || logicalSize <= 0 {
		return nil
	}
	if action != "move" && action != "rename" {
		return nil
	}
	fromIndexPath = normalizeQuotaPath(fromIndexPath)
	toIndexPath = normalizeQuotaPath(toIndexPath)

	var deltas map[string]int64
	for _, fq := range ListFolderQuotasForSource(sourcePath) {
		if fq.LimitBytes <= 0 || (fq.UserID != 0 && fq.UserID != principal.ID) {
			continue
		}
		if !indexPathCovers(fq.Path, fromIndexPath) {
			continue
		}
		if indexPathCovers(fq.Path, toIndexPath) {
			continue
		}
		if quota.EffectiveMeter(configuredFolderMeter(fq), sourceName, fq.Path) != quota.MeterAccounted {
			continue
		}
		if deltas == nil {
			deltas = make(map[string]int64)
		}
		deltas[fq.ID] -= logicalSize
	}
	scopePath := scopeIndexPath(principal, sourceName)
	scopeDebit := indexPathCovers(scopePath, fromIndexPath) && !indexPathCovers(scopePath, toIndexPath)
	if len(deltas) == 0 && !scopeDebit {
		return nil
	}
	quotasMux.Lock()
	defer quotasMux.Unlock()
	for id, delta := range deltas {
		if err := applyCounterDeltaLocked(id, delta); err != nil {
			return err
		}
	}
	if scopeDebit {
		for _, id := range accountedScopeQuotaIDs(principal, sourceName, sourcePath) {
			if err := applyCounterDeltaLocked(id, -logicalSize); err != nil {
				return err
			}
		}
	}
	signalQuotaFlush()
	return nil
}

// OverwriteBytesForPath returns replacement bytes at dest using accounted (logical) sizing.
func OverwriteBytesForPath(sourceName, indexPath, realPath string, isDir bool) int64 {
	return overwriteBytesAtPath(sourceName, indexPath, realPath, isDir, quota.MeterAccounted)
}