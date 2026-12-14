type Picker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{
  createWritable: () => Promise<{
    write: (data: Uint8Array) => Promise<void>;
    close: () => Promise<void>;
  }>;
}>;
export async function downloadFile(
  name: string,
  mime: string,
  load: () => Promise<Uint8Array>,
) {
  const picker = (window as Window & { showSaveFilePicker?: Picker })
    .showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker.call(window, {
        suggestedName: name,
        types: [
          {
            description: name,
            accept: { [mime]: ["." + name.split(".").pop()] },
          },
        ],
      });
      const data = await load();
      const file = await handle.createWritable();
      await file.write(data);
      await file.close();
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      throw e;
    }
    return;
  }
  const data = await load();
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(data)], { type: mime }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
