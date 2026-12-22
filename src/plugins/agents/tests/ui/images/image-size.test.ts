import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bytesOfBase64, imageSize, openBox, openRoom, thumbnailBox } from "../../../src/ui/images/image-size.ts";

// A picture's size as read from its first bytes. The fixtures are files an image tool wrote (base64 below), so the
// parser meets real headers; the sizes asserted are the ones the tool was told to make.

const PNG_120_BY_80 =
  "iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAMAAADlRUG7AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAADUExURf8AABniCTcAAAAHdElNRQfqDBISJAHdpkZ/AAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTE4VDE4OjM2OjAxKzAwOjAwbox6IAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0xOFQxODozNjowMSswMDowMB/RwpwAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMThUMTg6MzY6MDErMDA6MDBIxONDAAAAIElEQVRo3u3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAHgwJdAAAccQSrUAAAAASUVORK5CYII=";
const GIF_30_BY_20 = "R0lGODlhHgAUAPAAAAAA/wAAACH5BAAAAAAALAAAAAAeABQAAAIXhI+py+0Po5y02ouz3rz7D4biSJZmUgAAOw==";
const JPEG_64_BY_48 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAwAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCIAlowAAAAAAAAAAAAAAAAAAAAAD//2Q==";
const PROGRESSIVE_JPEG_70_BY_30 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wgARCAAeAEYDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAABP/aAAwDAQACEAMQAAABmCqwAAAAAAAAD//EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEAAQUCE//EABQRAQAAAAAAAAAAAAAAAAAAADD/2gAIAQMBAT8BL//EABQRAQAAAAAAAAAAAAAAAAAAADD/2gAIAQIBAT8BL//EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEABj8CE//EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEAAT8hE//aAAwDAQACAAMAAAAQBBBBBBBBBB//xAAUEQEAAAAAAAAAAAAAAAAAAAAw/9oACAEDAQE/EC//xAAUEQEAAAAAAAAAAAAAAAAAAAAw/9oACAECAQE/EC//xAAUEAEAAAAAAAAAAAAAAAAAAABQ/9oACAEBAAE/EBP/2Q==";
const WEBP_LOSSY_50_BY_40 =
  "UklGRk4AAABXRUJQVlA4IEIAAACQAwCdASoyACgAPtForlIoJiQioqgBABoJZwDUFAd7tTT/c1AAAP7wRd//6MP//Gkf/00j4uHgy22Cit1PKd9RAAA=";
const WEBP_LOSSLESS_50_BY_40 = "UklGRiIAAABXRUJQVlA4TBYAAAAvMcAJAAfQ//5H/wNAQvi/Xozof2oB";
const WEBP_EXTENDED_50_BY_40 =
  "UklGRqoBAABXRUJQVlA4WAoAAAAQAAAAMQAAJwAAQUxQSKcAAAABX6CokSQ1uC8+Jg+s4iIiQAZ6/s7PlwHFtrVlGQ7RXSPDoHt3d+tMgu7V3Z/hAY/wS47oPwO3bRux7e19zicU/0IzVharho0jeIdXCzGWb/DeHKQTfDY1IQyICD1nzoyA8qD6uAHqiAMV5k4w4Hu4O5KUFCJPaSGGlBFiTlkh9hQQTASbBacJvp/giwv+keCv8nMgSI4ga/x0CvLMrwB+zQiq7K81BQBWUDgg3AAAANAFAJ0BKjIAKAA+zValS6eko6GtS2jwGYlmAxgA87mZpoBvEvPn+xN+w3pKgfzBCszmaFL6bAgA/u6IZR+3f//E1XSkU5UL9wj1jg/6mJ+ftPbtizA63kVuPKudC/x/R64TBLmnJbdjd5Ik6EfyBcJb+w/02+DL//E0T5YwLAZTPkDyzjABKXA6XRdZUSVkFUfQGQXn/j/+Nug7Htf150P1vTCJlS79yx6aj/dCCcb6k/+mUaZpVEpV2hPYnseqqUI6yBiDTX45clabi2md1zkYf0AJJaBE5rAAAAA=";

const bytes = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, "base64"));

describe("a picture's size from its header", () => {
  const known: [string, string, { width: number; height: number }][] = [
    ["a PNG", PNG_120_BY_80, { width: 120, height: 80 }],
    ["a GIF", GIF_30_BY_20, { width: 30, height: 20 }],
    ["a baseline JPEG", JPEG_64_BY_48, { width: 64, height: 48 }],
    ["a progressive JPEG", PROGRESSIVE_JPEG_70_BY_30, { width: 70, height: 30 }],
    ["a lossy WebP", WEBP_LOSSY_50_BY_40, { width: 50, height: 40 }],
    ["a lossless WebP", WEBP_LOSSLESS_50_BY_40, { width: 50, height: 40 }],
    ["an extended WebP", WEBP_EXTENDED_50_BY_40, { width: 50, height: 40 }],
  ];
  for (const [name, base64, size] of known) {
    it(`is read from ${name}`, () => {
      assert.deepEqual(imageSize(bytes(base64)), size);
    });
  }

  it("is read from a JPEG whose EXIF block comes before the frame header", () => {
    const jpeg = bytes(JPEG_64_BY_48);
    const exif = new Uint8Array(2 + 2 + 6 + 3000);
    exif.set([0xff, 0xe1, (3006 + 2) >> 8, (3006 + 2) & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0]);
    const withExif = new Uint8Array([...jpeg.subarray(0, 2), ...exif, ...jpeg.subarray(2)]);
    assert.deepEqual(imageSize(withExif), { width: 64, height: 48 });
  });

  it("is not guessed from a JPEG whose frame header is not in the bytes given", () => {
    const jpeg = bytes(JPEG_64_BY_48);
    const frameAt = jpeg.findIndex((value, index) => value === 0xff && jpeg[index + 1] === 0xc0);
    assert.ok(frameAt > 0);
    assert.equal(imageSize(jpeg.subarray(0, frameAt + 6)), undefined);
    assert.equal(imageSize(jpeg.subarray(0, frameAt)), undefined);
  });

  it("is not guessed from a PNG cut inside its header chunk", () => {
    const png = bytes(PNG_120_BY_80);
    assert.deepEqual(imageSize(png.subarray(0, 24)), { width: 120, height: 80 });
    assert.equal(imageSize(png.subarray(0, 23)), undefined);
    assert.equal(imageSize(png.subarray(0, 20)), undefined);
    assert.equal(imageSize(png.subarray(0, 8)), undefined);
  });

  it("is not guessed from a GIF or a WebP cut inside its header", () => {
    assert.equal(imageSize(bytes(GIF_30_BY_20).subarray(0, 9)), undefined);
    assert.equal(imageSize(bytes(WEBP_LOSSY_50_BY_40).subarray(0, 29)), undefined);
    assert.equal(imageSize(bytes(WEBP_LOSSLESS_50_BY_40).subarray(0, 24)), undefined);
    assert.equal(imageSize(bytes(WEBP_EXTENDED_50_BY_40).subarray(0, 29)), undefined);
  });

  it("is undefined for an SVG, for text and for bytes that are no picture", () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    assert.equal(imageSize(svg), undefined);
    assert.equal(imageSize(new TextEncoder().encode("just some words, long enough to hold a header")), undefined);
    assert.equal(imageSize(Uint8Array.from({ length: 64 }, (_unused, index) => (index * 37 + 11) % 256)), undefined);
  });

  it("is undefined for an empty input", () => {
    assert.equal(imageSize(new Uint8Array(0)), undefined);
  });

  it("is undefined for a PNG that says it is empty", () => {
    const png = bytes(PNG_120_BY_80).slice(0, 24);
    png.set([0, 0, 0, 0], 16);
    assert.equal(imageSize(png), undefined);
  });
});

describe("the size a header states, for a range of sizes", () => {
  const sizes: [number, number][] = [
    [1, 1],
    [2, 3],
    [255, 256],
    [4096, 1],
    [16383, 16383],
  ];

  const pngOf = (width: number, height: number): Uint8Array => {
    const head = new Uint8Array(24);
    head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(head.buffer).setUint32(16, width);
    new DataView(head.buffer).setUint32(20, height);
    return head;
  };
  const gifOf = (width: number, height: number): Uint8Array => {
    const head = new Uint8Array(10);
    head.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    new DataView(head.buffer).setUint16(6, width, true);
    new DataView(head.buffer).setUint16(8, height, true);
    return head;
  };
  const jpegOf = (width: number, height: number): Uint8Array => {
    const head = new Uint8Array(13);
    head.set([0xff, 0xd8, 0xff, 0xc2, 0, 11, 8]);
    new DataView(head.buffer).setUint16(7, height);
    new DataView(head.buffer).setUint16(9, width);
    return head;
  };
  const webpLosslessOf = (width: number, height: number): Uint8Array => {
    const head = new Uint8Array(25);
    head.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 0, 0, 0, 0, 0x2f]);
    new DataView(head.buffer).setUint32(21, (width - 1) | ((height - 1) << 14), true);
    return head;
  };
  const webpExtendedOf = (width: number, height: number): Uint8Array => {
    const head = new Uint8Array(30);
    head.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0]);
    const threeBytes = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
    head.set(threeBytes(width - 1), 24);
    head.set(threeBytes(height - 1), 27);
    return head;
  };

  const builders: [string, (width: number, height: number) => Uint8Array][] = [
    ["PNG", pngOf],
    ["GIF", gifOf],
    ["JPEG", jpegOf],
    ["lossless WebP", webpLosslessOf],
    ["extended WebP", webpExtendedOf],
  ];
  for (const [name, build] of builders) {
    it(`is the size that the ${name} header states`, () => {
      for (const [width, height] of sizes)
        assert.deepEqual(imageSize(build(width, height)), { width, height }, `${width}x${height}`);
    });
  }
});

describe("base64 text as bytes", () => {
  it("decodes what Buffer encodes, for every length around a group boundary", () => {
    for (let length = 0; length <= 9; length += 1) {
      const original = Uint8Array.from({ length }, (_unused, index) => (index * 53 + 200) % 256);
      assert.deepEqual(bytesOfBase64(Buffer.from(original).toString("base64")), original, `${length} bytes`);
    }
  });

  it("decodes the whole groups of a text cut inside a group", () => {
    assert.deepEqual(bytesOfBase64("QUJDRA"), new TextEncoder().encode("ABC"));
  });

  it("decodes a header from the text of a picture, so its size can be read", () => {
    assert.deepEqual(imageSize(bytesOfBase64(PNG_120_BY_80)), { width: 120, height: 80 });
  });
});

describe("the box a picture is drawn in", () => {
  it("is the picture's own size for a thumbnail of a picture that fits in 320 x 200", () => {
    assert.deepEqual(thumbnailBox({ width: 120, height: 80 }), { width: 120, height: 80 });
    assert.deepEqual(thumbnailBox({ width: 320, height: 200 }), { width: 320, height: 200 });
  });

  it("is scaled down to the width of 320 for a wide picture, aspect kept", () => {
    assert.deepEqual(thumbnailBox({ width: 640, height: 320 }), { width: 320, height: 160 });
  });

  it("is scaled down to the height of 200 for a tall picture, aspect kept", () => {
    assert.deepEqual(thumbnailBox({ width: 300, height: 600 }), { width: 100, height: 200 });
  });

  it("is never smaller than a pixel on a side, even for a picture that is a line", () => {
    assert.deepEqual(thumbnailBox({ width: 4000, height: 1 }), { width: 320, height: 1 });
  });

  it("is 240 x 160 for a picture whose size is not known, thumbnail or open", () => {
    assert.deepEqual(thumbnailBox(undefined), { width: 240, height: 160 });
    assert.deepEqual(openBox(undefined, 700), { width: 240, height: 160 });
  });

  it("is as wide as the room allows for a picture opened, and no wider than the picture", () => {
    assert.deepEqual(openBox({ width: 1400, height: 700 }, 700), { width: 700, height: 350 });
    assert.deepEqual(openBox({ width: 600, height: 400 }, 700), { width: 600, height: 400 });
    assert.deepEqual(openBox({ width: 700, height: 100 }, 700), { width: 700, height: 100 });
  });

  it("is the column's width less what sits beside the picture, and at least a pixel", () => {
    assert.equal(openRoom(760, 40), 720);
    assert.equal(openRoom(300, 40), 260);
    assert.equal(openRoom(30, 40), 1);
  });

  it("opens no wider than a narrow column, whatever the picture's width, aspect kept", () => {
    const room = openRoom(300, 40);
    assert.deepEqual(openBox({ width: 600, height: 400 }, room), { width: 260, height: 173 });
    assert.deepEqual(openBox({ width: 200, height: 100 }, room), { width: 200, height: 100 });
    assert.deepEqual(openBox({ width: 1200, height: 100 }, openRoom(30, 40)), { width: 1, height: 1 });
  });

  it("opens a picture of unknown size no wider than a narrow column", () => {
    assert.deepEqual(openBox(undefined, 120), { width: 120, height: 80 });
    assert.deepEqual(openBox(undefined, 700), { width: 240, height: 160 });
  });
});
