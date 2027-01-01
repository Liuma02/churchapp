/** Virtual camera drivers take NV12: brightness first, then the two colour planes interleaved. */
export function i420ToNv12(source: Uint8Array, layout: ReadonlyArray<{ offset: number; stride: number }>, width: number, height: number): Uint8Array<ArrayBuffer> {
  const target = new Uint8Array((width * height * 3) / 2);
  const [y, u, v] = layout as [{ offset: number; stride: number }, { offset: number; stride: number }, { offset: number; stride: number }];
  for (let row = 0; row < height; row += 1) target.set(source.subarray(y.offset + row * y.stride, y.offset + row * y.stride + width), row * width);
  let out = width * height;
  for (let row = 0; row < height / 2; row += 1) {
    let a = u.offset + row * u.stride;
    let b = v.offset + row * v.stride;
    for (let column = 0; column < width / 2; column += 1) { target[out++] = source[a++]!; target[out++] = source[b++]!; }
  }
  return target;
}
