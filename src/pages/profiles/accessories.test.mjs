// node --experimental-strip-types --test src/pages/profiles/accessories.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { equip, sameAccessories } from "./accessories.ts";

test("outfit identity ignores order but includes slots and tint", () => {
  const head = { id: "crown" }, feet = { id: "shoes", color: "#223344" };
  assert(sameAccessories(undefined, {}));
  assert(sameAccessories({ head, feet }, { feet, head }));
  assert(!sameAccessories({ head }, { face: head }));
  assert(!sameAccessories({ feet }, { feet: { id: feet.id } }));
});

test("replacing a conflicting slot preserves the draft and retired items", () => {
  const head = { id: "retired" }, current = { head, back: { id: "pack" } };
  const wings = { id: "angel", slot: "wings", conflicts: [] };
  const { next, replaced } = equip(current, wings, []);
  assert.deepEqual(next, { head, wings: { id: "angel" } });
  assert.deepEqual(replaced, ["pack"]);
  assert.equal(current.back.id, "pack");
  const pack = { id: "pack", slot: "back", conflicts: ["tail"] };
  assert.deepEqual(equip(current, { id: "fox", slot: "tail", conflicts: [] }, [pack]).next, { head, tail: { id: "fox" } });
});
