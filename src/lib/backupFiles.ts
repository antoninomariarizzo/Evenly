import { checkBackupSize } from "./backupSize";
import * as DocumentPicker from "expo-document-picker";
export async function pickBackup(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "application/json",
    base64: false,
  });
  if (result.canceled) return null;
  const file = result.assets[0].file;
  if (!file) throw new Error("This browser did not provide the selected file");
  try {
    checkBackupSize(file.size);
    return await file.text();
  } finally {
    URL.revokeObjectURL(result.assets[0].uri);
  }
}
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{
  createWritable(): Promise<{
    write(text: string): Promise<void>;
    close(): Promise<void>;
  }>;
}>;
const picker = () =>
  (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
export function exportLocationHelp() {
  return picker() ? "Choose a folder and filename in the Save dialog." : "";
}
export async function exportBackup(
  name: string,
  content: string | (() => Promise<string>),
) {
  const load = () =>
    typeof content === "string" ? Promise.resolve(content) : content();
  const save = picker();
  if (save) {
    try {
      const handle = await save.call(window, {
        suggestedName: name,
        types: [
          {
            description: "Evenly backup",
            accept: { "application/json": [".json"] },
          },
        ],
      });
      const text = await load();
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      throw error;
    }
    return;
  }
  const text = await load();
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
