import { describe, expect, it } from "vitest";
import { BASE_PATH, withBase } from "./base-path";

describe("withBase", () => {
  it("prefixes app-relative paths, including the app's own /journal page", () => {
    expect(withBase("/api/coach")).toBe(`${BASE_PATH}/api/coach`);
    expect(withBase("/journal")).toBe(`${BASE_PATH}/journal`);
    expect(withBase("/")).toBe(`${BASE_PATH}/`);
  });

  it("leaves absolute and protocol-relative URLs alone", () => {
    expect(withBase("https://x.com/a")).toBe("https://x.com/a");
    expect(withBase("//x.com/a")).toBe("//x.com/a");
    expect(withBase("blob:abc")).toBe("blob:abc");
  });
});
