import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Markdown, renderInline } from "@/components/Markdown";
import { createSSEParser } from "@/lib/sse";

describe("Markdown sanitisation", () => {
  it("escapes raw HTML", () => {
    const html = renderInline('<img src=x onerror="alert(1)"><script>alert(2)</script>');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img");
  });

  it("does not let a quote in a link URL break out of the href attribute", () => {
    const { container } = render(<Markdown source={'[اضغط](https://x.test/"onmouseover="alert(1))'} />);
    const a = container.querySelector("a");
    expect(a).not.toBeNull();
    expect(a!.getAttribute("onmouseover")).toBeNull();
    expect(a!.attributes.length).toBeLessThanOrEqual(4); // href, target, rel, class
  });

  it("never renders javascript: or data: links", () => {
    const { container } = render(<Markdown source={"[x](javascript:alert(1)) [y](data:text/html,hi) javascript:alert(3)"} />);
    expect(container.querySelector("a")).toBeNull();
  });

  it("autolinks https URLs with rel=noopener", () => {
    const { container } = render(<Markdown source={"المصدر: https://example.test/law"} />);
    const a = container.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("https://example.test/law");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  it("turns verified citation tags into anchors and leaves unknown ones inert", () => {
    const { container } = render(
      <Markdown source={"نص [S1] ومستند [D1:3] ومجهول [S7]"} anchorPrefix="cite-m1" validTags={new Set(["S1", "D1:3"])} />,
    );
    const anchors = [...container.querySelectorAll("a.cite-chip")].map((a) => a.getAttribute("href"));
    expect(anchors).toEqual(["#cite-m1-S1", "#cite-m1-D1-3"]);
    expect(container.textContent).toContain("7");
  });
});

describe("SSE parser", () => {
  it("handles events split across chunks and CRLF line endings", () => {
    const events: unknown[] = [];
    const p = createSSEParser((e) => events.push(e));
    p.push('data: {"type":"meta","a":1}\r\n\r\ndata: {"type":"del');
    p.push('ta","text":"مر"}\n\n');
    p.push('data: not-json\n\ndata: {"type":"done"}\n\n');
    expect(events).toEqual([{ type: "meta", a: 1 }, { type: "delta", text: "مر" }, { type: "done" }]);
    expect(p.rest()).toBe("");
  });
});
