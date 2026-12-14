import { expect, it, vi } from "vitest";
import { getDocumentAsync } from "expo-document-picker";
import { pickBackup } from "../src/lib/backupFiles";
import { pickBackup as pickNativeBackup } from "../src/lib/backupFiles.native";
import { maxBackupBytes } from "../src/lib/backupSize";

vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));

it("checks browser backup size before reading and accepts the boundary", async () => {
  const blob = new File(["{}"], "backup.json");
  const text = vi.spyOn(blob, "text");
  const size = vi.spyOn(blob, "size", "get");
  vi.mocked(getDocumentAsync).mockResolvedValue({
    canceled: false,
    assets: [
      {
        file: blob,
        uri: URL.createObjectURL(blob),
        name: blob.name,
        lastModified: blob.lastModified,
      },
    ],
  });
  size.mockReturnValue(maxBackupBytes + 1);
  await expect(pickBackup()).rejects.toThrow("1.5 MB");
  expect(text).not.toHaveBeenCalled();
  size.mockReturnValue(maxBackupBytes);
  expect(await pickBackup()).toBe("{}");
  expect(getDocumentAsync).toHaveBeenCalledWith(
    expect.objectContaining({ base64: false }),
  );
});

const handle = vi.hoisted(() => ({
  size: null as number | null,
  readBytes: vi.fn(),
  close: vi.fn(),
}));
vi.mock("expo-file-system", () => ({
  FileMode: { ReadOnly: "r" },
  File: class {
    open() {
      return handle;
    }
  },
}));

it("bounds native reads even without size metadata and closes rejected files", async () => {
  vi.mocked(getDocumentAsync).mockResolvedValue({
    canceled: false,
    assets: [
      { uri: "file:///backup.json", name: "backup.json", lastModified: 0 },
    ],
  });
  handle.size = maxBackupBytes + 1;
  await expect(pickNativeBackup()).rejects.toThrow("1.5 MB");
  expect(handle.readBytes).not.toHaveBeenCalled();
  handle.size = null;
  handle.readBytes.mockResolvedValue(new Uint8Array(maxBackupBytes + 1));
  await expect(pickNativeBackup()).rejects.toThrow("1.5 MB");
  expect(handle.readBytes).toHaveBeenCalledWith(maxBackupBytes + 1);
  expect(handle.close).toHaveBeenCalledTimes(2);
});
