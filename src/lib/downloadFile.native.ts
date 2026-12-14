import { Directory } from "expo-file-system";
export async function downloadFile(
  name: string,
  mime: string,
  load: () => Promise<Uint8Array>,
) {
  const dir = await Directory.pickDirectoryAsync();
  const data = await load();
  const file = dir.createFile(name, mime);
  await file.write(data);
}
