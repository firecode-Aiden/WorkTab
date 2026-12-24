import test from "node:test";
import assert from "node:assert/strict";
import { cropLayout, fillZoom } from "../extension/icon-crop-data.js";

test("默认完整显示横图和竖图，透明边缘保留", () => {
  assert.deepEqual(cropLayout(400, 200, 1, 0, 0, 128), { x: 0, y: 32, width: 128, height: 64 });
  assert.deepEqual(cropLayout(200, 400, 1, 0, 0, 128), { x: 32, y: 0, width: 64, height: 128 });
});

test("填满后的缩放裁剪中心，拖动可选择图像左右部分", () => {
  assert.equal(fillZoom(400, 200), 2);
  assert.deepEqual(cropLayout(400, 200, 2, 0, 0, 128), { x: -64, y: 0, width: 256, height: 128 });
  assert.deepEqual(cropLayout(400, 200, 2, 0.5, 0, 128), { x: 0, y: 0, width: 256, height: 128 });
  assert.deepEqual(cropLayout(400, 200, 2, -0.5, 0, 128), { x: -128, y: 0, width: 256, height: 128 });
});

test("位置夹在边界内，不能将图片完全移出裁剪框", () => {
  assert.deepEqual(cropLayout(400, 200, 2, 99, -99, 128), { x: 0, y: 0, width: 256, height: 128 });
  assert.deepEqual(cropLayout(400, 200, 1, 99, 99, 128), { x: 0, y: 64, width: 128, height: 64 });
});

test("拒绝无效图片尺寸和缩放", () => {
  for (const dimensions of [[0,100,1], [100,Infinity,1], [100,100,0], [100,100,NaN]])
    assert.throws(() => cropLayout(...dimensions), /图片|缩放/);
});
