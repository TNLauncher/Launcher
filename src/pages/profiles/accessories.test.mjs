// node --experimental-strip-types --test src/pages/profiles/accessories.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { catalogOrder, equip, outfitForSlot, sameAccessories } from "./accessories.ts";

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

test("offline saves preserve the destination, never silently drop or inherit items", () => {
  const look = { name: "", skin: "skin", cape: null, elytra: null, slim: false, accessories: { head: { id: "crown" } } };
  const target = { ...look, slot: 1, accessories: { wings: { id: "wings" } } };
  assert.equal(outfitForSlot(look, undefined, "New", false), undefined);
  assert.equal(outfitForSlot(look, target, "Replace", false), undefined);
  assert.equal(outfitForSlot({ ...look, accessories: {} }, target, "Clear", false), undefined);
  assert.equal(outfitForSlot(look, { ...target, unavailable: true }, "Broken", true), undefined);
  const textures = outfitForSlot({ ...look, skin: "updated" }, { ...look, slot: 0 }, "", false);
  assert.equal(textures.skin, "updated");
  assert(!("accessories" in textures));
  assert.deepEqual(outfitForSlot(look, target, " Copy ", true), { ...look, name: "Copy" });
  assert.deepEqual(outfitForSlot({ ...look, accessories: {} }, target, "", true).accessories, {});
});

test("catalog starts with one item per slot and same-slot replacement reports the old item", () => {
  const shoes = { slot: "feet", id: "shoes", name: "Shoes", conflicts: [] };
  const boots = { ...shoes, id: "boots", name: "Boots" };
  const crown = { slot: "head", id: "crown" };
  const items = [shoes, boots, crown];
  assert.deepEqual(catalogOrder(items), [shoes, crown, boots]);
  const current = { feet: { id: "shoes", color: "#222222" } };
  assert.deepEqual(equip(current, boots, items), { next: { feet: { id: "boots" } }, replaced: ["Shoes"] });
  assert.equal(current.feet.color, "#222222");
});
