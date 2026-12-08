package quota

import (
	"os"

	"github.com/gtsteffaniak/filebrowser/backend/internal/database/users"
	"github.com/gtsteffaniak/filebrowser/backend/internal/state"
)

// CopyMoveContext describes a copy/move/rename admission check.
type CopyMoveContext struct {
	Principal       *users.User
	Action          string
	FromSourceName  string
	ToSourceName    string
	FromSourcePath  string
	ToSourcePath    string
	FromIndexPath   string
	ToIndexPath     string
	RealFromPath    string
	RealToPath      string
	IsSrcDir        bool
	DestExists      bool
	OverwriteBytes  int64 // deprecated: prefer RealToPath + DestExists
	ShareHash       string
	ShareLimitBytes int64
	SessionID       string
}

// ReserveCopyMove reserves quota before a copy/move/rename.
func ReserveCopyMove(ctx CopyMoveContext) error {
	logicalSize, indexedSize, ok := state.CopyMovePathSizes(ctx.FromSourceName, ctx.FromIndexPath, ctx.RealFromPath, ctx.IsSrcDir)
	if !ok {
		if state.HasApplicableQuotas(ctx.Principal, ctx.ToSourcePath, ctx.ToIndexPath, ctx.ShareHash, ctx.ShareLimitBytes) {
			return newError(CodeUsageUnknown, "", "", 0, 0, 0, "indexed size unavailable for quota check")
		}
		return nil
	}
	overwriteLogical, overwriteIndexed := int64(0), int64(0)
	if ctx.DestExists && ctx.RealToPath != "" {
		dstDir := ctx.IsSrcDir
		if st, err := os.Stat(ctx.RealToPath); err == nil {
			dstDir = st.IsDir()
		}
		overwriteLogical, overwriteIndexed, _ = state.CopyMovePathSizes(ctx.ToSourceName, ctx.ToIndexPath, ctx.RealToPath, dstDir)
	} else if ctx.OverwriteBytes > 0 {
		overwriteLogical = ctx.OverwriteBytes
		overwriteIndexed = ctx.OverwriteBytes
	}
	checks := state.BuildCopyMoveReserveChecks(
		ctx.Principal,
		ctx.ToSourceName,
		ctx.ToSourcePath,
		ctx.FromIndexPath,
		ctx.ToIndexPath,
		ctx.Action,
		logicalSize,
		indexedSize,
		overwriteLogical,
		overwriteIndexed,
		ctx.ShareHash,
		ctx.ShareLimitBytes,
	)
	if len(checks) == 0 {
		return nil
	}
	if err := state.ReserveQuota(ctx.SessionID, checks); err != nil {
		return mapReserveError(err, checks)
	}
	return nil
}

// CommitCopyMove commits reserved quota after a successful copy/move/rename.
// itemLogicalSize should be captured before the rename when possible; pass zero to re-resolve from index paths.
func CommitCopyMove(ctx CopyMoveContext, itemLogicalSize int64) error {
	if itemLogicalSize <= 0 {
		var ok bool
		itemLogicalSize, _, ok = state.CopyMovePathSizes(ctx.FromSourceName, ctx.FromIndexPath, ctx.RealFromPath, ctx.IsSrcDir)
		if !ok {
			itemLogicalSize, _, ok = state.CopyMovePathSizes(ctx.FromSourceName, ctx.FromIndexPath, "", ctx.IsSrcDir)
			if !ok {
				itemLogicalSize = 0
			}
		}
	}
	if err := state.CommitQuota(ctx.SessionID, 0); err != nil {
		return err
	}
	if itemLogicalSize <= 0 {
		return nil
	}
	return state.ApplyCopyMoveSourceDebit(ctx.Principal, ctx.FromSourceName, ctx.ToSourcePath, ctx.FromIndexPath, ctx.ToIndexPath, ctx.Action, ctx.ShareHash, itemLogicalSize)
}

// ReleaseCopyMove releases quota reservation on failure.
func ReleaseCopyMove(sessionID string) {
	state.ReleaseQuota(sessionID)
}

// OverwriteBytesAtPath returns replacement bytes at dest when replacing an existing path.
func OverwriteBytesAtPath(sourceName, indexPath string, isDir bool) int64 {
	return OverwriteBytesAtRealPath(sourceName, indexPath, "", isDir)
}

// OverwriteBytesAtRealPath returns logical replacement bytes using the real filesystem path when set.
func OverwriteBytesAtRealPath(sourceName, indexPath, realPath string, isDir bool) int64 {
	if realPath != "" {
		return state.OverwriteBytesForPath(sourceName, indexPath, realPath, isDir)
	}
	size, ok := state.IndexedPathBytes(sourceName, indexPath, isDir)
	if !ok {
		return 0
	}
	return size
}
