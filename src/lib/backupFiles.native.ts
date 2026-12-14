import { checkBackupSize, maxBackupBytes } from "./backupSize";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, FileMode } from "expo-file-system";
export async function pickBackup(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "application/json",
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const handle = new File(result.assets[0].uri).open(FileMode.ReadOnly);
  try {
    if (handle.size !== null) checkBackupSize(handle.size);
    const bytes = await handle.readBytes(maxBackupBytes + 1);
    checkBackupSize(bytes.length);
    return new TextDecoder().decode(bytes);
  } finally {
    handle.close();
  }
}
export async function exportBackup(
  name: string,
  content: string | (() => Promise<string>),
) {
  const directory = await Directory.pickDirectoryAsync();
  const text = typeof content === "string" ? content : await content();
  const file = directory.createFile(name, "application/json");
  await file.write(text);
}
export function exportLocationHelp() {
  return "Choose a folder to save your backup, or choose a backup file to recover.";
}
