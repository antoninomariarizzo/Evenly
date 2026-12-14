import { expect, it, vi } from "vitest";
import { readRequestJson } from "../worker/index";
import { ValidationError } from "../shared/validation";

function request(body: string | ReadableStream<Uint8Array>) {
  return new Request("https://evenly.example/api/mutate", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit);
}
it("accepts the exact byte limit and rejects one extra byte", async () => {
  const content = JSON.stringify({ value: "x".repeat(1_500_000 - 12) });
  expect(new TextEncoder().encode(content)).toHaveLength(1_500_000);
  expect((await readRequestJson(request(content))).value).toHaveLength(
    1_500_000 - 12,
  );
  await expect(readRequestJson(request(content + " "))).rejects.toMatchObject({
    status: 413,
  });
});
it("decodes UTF-8 across chunks and counts bytes instead of characters", async () => {
  const bytes = new TextEncoder().encode('{"value":"é"}');
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, 11));
      c.enqueue(bytes.slice(11));
      c.close();
    },
  });
  expect(await readRequestJson(request(stream))).toEqual({ value: "é" });
  await expect(
    readRequestJson(request(JSON.stringify({ value: "é".repeat(750_000) }))),
  ).rejects.toMatchObject({ status: 413 });
});
it("cancels oversized streams without consuming their remaining data", async () => {
  const cancel = vi.fn();
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        pulls++;
        c.enqueue(new Uint8Array(500_001));
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  await expect(readRequestJson(request(stream))).rejects.toMatchObject({
    status: 413,
  });
  expect(cancel).toHaveBeenCalledOnce();
  expect(pulls).toBe(3);
});
it.each(["null", "[]", "42", '"text"'])(
  "rejects non-object JSON %s",
  async (body) => {
    await expect(readRequestJson(request(body))).rejects.toBeInstanceOf(
      ValidationError,
    );
  },
);
it("rejects malformed and empty JSON", async () => {
  for (const body of ["", "{"])
    await expect(readRequestJson(request(body))).rejects.toMatchObject({
      status: 400,
    });
});
