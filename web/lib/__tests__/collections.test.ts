// groupBy: groups in first-seen order, items in theirs, an optional value per item.
import assert from "node:assert/strict";
import test from "node:test";
import { groupBy } from "../collections";

test("groupBy keeps the order of groups and of the items in each", () => {
  const rows = [
    { aid: 2, price: 10 },
    { aid: 1, price: 5 },
    { aid: 2, price: 7 },
  ];
  assert.deepEqual([...groupBy(rows, (r) => r.aid)], [
    [2, [rows[0], rows[2]]],
    [1, [rows[1]]],
  ]);
  assert.deepEqual([...groupBy(rows, (r) => String(r.aid), (r) => r.price)], [
    ["2", [10, 7]],
    ["1", [5]],
  ]);
  assert.equal(groupBy([], (x) => x).size, 0);
});
