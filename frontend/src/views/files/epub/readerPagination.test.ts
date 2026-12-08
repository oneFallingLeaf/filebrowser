import { describe, expect, it } from "vitest";
import { pageTurnOffset } from "./readerPagination.ts";

const horizontal = { step: 720, extent: 2160, direction: "forward" } as const;

describe("EPUB page turns", () => {
  it("turns from the nearest page rather than adding a delta to a drifted offset", () => {
    expect(pageTurnOffset({ ...horizontal, offset: 725 }, "previous")).toBe(0);
    expect(pageTurnOffset({ ...horizontal, offset: 1435 }, "previous")).toBe(720);
    expect(pageTurnOffset({ ...horizontal, offset: 725 }, "next")).toBe(1440);
  });

  it("crosses the spine on the first press even when the start or end has drifted", () => {
    expect(pageTurnOffset({ ...horizontal, offset: 4 }, "previous")).toBeNull();
    expect(pageTurnOffset({ ...horizontal, offset: 2159.2 }, "next")).toBeNull();
    expect(pageTurnOffset({ ...horizontal, offset: 0, extent: 0 }, "next")).toBeNull();
  });

  it("lands on the last page without overshooting a partial final viewport", () => {
    const partial = { ...horizontal, extent: 1500 };
    expect(pageTurnOffset({ ...partial, offset: 1440 }, "next")).toBe(1500);
    expect(pageTurnOffset({ ...partial, offset: 1500 }, "previous")).toBe(1440);
    expect(pageTurnOffset({ ...horizontal, extent: 2161, offset: 2160 }, "next")).toBeNull();
  });

  it("uses logical reading order for negative and positive RTL scroll offsets", () => {
    expect(pageTurnOffset({ ...horizontal, direction: "negative", offset: -4 }, "previous")).toBeNull();
    expect(pageTurnOffset({ ...horizontal, direction: "negative", offset: -720 }, "next")).toBe(-1440);
    expect(pageTurnOffset({ ...horizontal, direction: "reverse", offset: 2156 }, "previous")).toBeNull();
    expect(pageTurnOffset({ ...horizontal, direction: "reverse", offset: 720 }, "next")).toBe(0);
    expect(pageTurnOffset({ ...horizontal, direction: "reverse", offset: 0 }, "next")).toBeNull();
  });
});
