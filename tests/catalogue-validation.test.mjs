import { strict as assert } from "node:assert";
import test from "node:test";

import { catalogueCategory, PRODUCT_CATEGORIES } from "../lib/products/types.ts";
import { productColorHexSchema, validateProductDraft } from "../lib/validation/products.ts";

const uuid = "11111111-1111-4111-8111-111111111111";

function draft(overrides = {}) {
  return {
    clientUuid: uuid,
    name: "Classic Belt",
    description: "Full-grain leather belt.",
    category: "belt",
    basePrice: 4500,
    discountPercent: 0,
    barcode: null,
    isWebsitePublished: false,
    colors: [{ name: "Brown", hex: "#5D4037", stockQuantity: 3, images: [] }],
    ...overrides,
  };
}

test("belts are a catalogue category, matching the storefront", () => {
  assert.deepEqual([...PRODUCT_CATEGORIES], ["bag", "shoe", "belt"]);
  const parsed = validateProductDraft(draft());
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.category, "belt");
});

test("a belt subcategory resolves to the belt type, like the website form", () => {
  const categories = [
    { id: "a", name: "Belts", slug: "belts", parentId: null },
    { id: "b", name: "Dress Belts", slug: "dress-belts", parentId: "a" },
    { id: "c", name: "Shoes", slug: "shoes", parentId: null },
    { id: "d", name: "Bags", slug: "bags", parentId: null },
  ];
  assert.equal(catalogueCategory(categories, "b", "bag"), "belt");
  assert.equal(catalogueCategory(categories, "c", "bag"), "shoe");
  assert.equal(catalogueCategory(categories, "d", "bag"), "bag");
  assert.equal(catalogueCategory(null, "belt", "bag"), "belt");
});

test("pasted HEX values are normalised to #RRGGBB and invalid ones refused", () => {
  assert.equal(productColorHexSchema.parse("9C6644"), "#9C6644");
  assert.equal(productColorHexSchema.parse(" #805536 "), "#805536");
  for (const bad of ["9C66GG", "#FFF", "", "#1234567"]) {
    assert.equal(productColorHexSchema.safeParse(bad).success, false, bad);
  }
  const parsed = validateProductDraft(draft({ colors: [{ name: "Tan", hex: "9c6644", stockQuantity: 0, images: [] }] }));
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.colors[0].hex, "#9c6644");
});
