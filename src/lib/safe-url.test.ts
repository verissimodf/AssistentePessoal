import { describe, expect, it } from "vitest";
import { safeHref } from "@/lib/safe-url";

describe("safeHref", () => {
  it("keeps absolute http(s) URLs", () => {
    expect(safeHref("https://exemplo.com/a?b=1")).toBe("https://exemplo.com/a?b=1");
    expect(safeHref("http://exemplo.com")).toBe("http://exemplo.com/");
  });

  it("refuses script, data and other schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(safeHref(bad)).toBeUndefined();
    }
  });

  it("refuses relative, empty and non-string values", () => {
    for (const bad of ["/admin", "exemplo.com", "", "   ", undefined, null, 42]) {
      expect(safeHref(bad)).toBeUndefined();
    }
  });
});
