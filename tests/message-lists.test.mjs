import { expect, test } from "vitest";

const { applyListOp, listProblem, readList, writeList } = await import("../lib/tool-framework/messageLists.ts");

const en = {
  name: "Tool",
  "keywords.0": "a",
  "keywords.1": "b",
  "keywords.2": "c",
  "content.faq.0.q": "Q0",
  "content.faq.0.a": "A0",
  "content.faq.1.q": "Q1",
  "content.faq.1.a": "A1",
};

test("reads items by position, fields together", () => {
  expect(readList(en, "keywords")).toEqual([["a"], ["b"], ["c"]]);
  expect(readList(en, "faq")).toEqual([
    ["Q0", "A0"],
    ["Q1", "A1"],
  ]);
  expect(readList(en, "howToUse")).toEqual([]);
});

test("removing an item shifts the rest and leaves other keys alone", () => {
  expect(applyListOp(en, { kind: "keywords", type: "remove", index: 0 })).toEqual({
    name: "Tool",
    "keywords.0": "b",
    "keywords.1": "c",
    "content.faq.0.q": "Q0",
    "content.faq.0.a": "A0",
    "content.faq.1.q": "Q1",
    "content.faq.1.a": "A1",
  });
});

test("moving a FAQ entry moves its question and answer together", () => {
  const moved = applyListOp(en, { kind: "faq", type: "move", from: 0, to: 1 });
  expect(moved["content.faq.0.q"]).toBe("Q1");
  expect(moved["content.faq.0.a"]).toBe("A1");
  expect(moved["content.faq.1.q"]).toBe("Q0");
  expect(moved["content.faq.1.a"]).toBe("A0");
});

test("a translation with a gap keeps its positions through a remove", () => {
  const fr = { "keywords.0": "a-fr", "keywords.2": "c-fr" };
  expect(applyListOp(fr, { kind: "keywords", type: "remove", index: 1 })).toEqual({
    "keywords.0": "a-fr",
    "keywords.1": "c-fr",
  });
  expect(applyListOp(fr, { kind: "keywords", type: "move", from: 2, to: 0 })).toEqual({
    "keywords.0": "c-fr",
    "keywords.1": "a-fr",
  });
});

test("out-of-range operations change nothing", () => {
  expect(applyListOp(en, { kind: "keywords", type: "remove", index: 9 })).toBe(en);
  expect(applyListOp(en, { kind: "keywords", type: "move", from: 9, to: 0 })).toBe(en);
});

test("writeList drops empty fields and keeps other keys", () => {
  expect(writeList(en, "keywords", [["x"], [""], ["z"]])).toMatchObject({
    name: "Tool",
    "keywords.0": "x",
    "keywords.2": "z",
  });
  expect(writeList(en, "keywords", [["x"]])["keywords.1"]).toBeUndefined();
});

test("a valid English structure has no problem; gaps and half FAQs do", () => {
  expect(listProblem(en)).toBeNull();
  expect(listProblem({ "keywords.0": "a", "keywords.2": "c" })).toMatch(/keywords\.1 is missing/);
  expect(listProblem({ "content.faq.0.q": "Q" })).toMatch(/both a question and an answer/);
});
