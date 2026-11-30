export type ReaderTheme = "light" | "dark" | "sepia" | "eink";
export type ReaderPreferences = {
  theme: ReaderTheme;
  fontSize: number;
  lineHeight: number;
  readMode: "page" | "scroll";
};

export const READER_PREFERENCES_KEY = "korealib.reader.preferences.v1";
const defaults: ReaderPreferences = { theme: "light", fontSize: 18, lineHeight: 1.6, readMode: "page" };

export function readReaderPreferences(storage?: Pick<Storage, "getItem">): ReaderPreferences {
  try {
    const value = JSON.parse((storage ?? window.localStorage).getItem(READER_PREFERENCES_KEY) || "null");
    if (!value || typeof value !== "object") return { ...defaults };
    const theme = ["light", "dark", "sepia", "eink"].includes(value.theme) ? value.theme : defaults.theme;
    return {
      theme,
      fontSize: Number.isInteger(value.fontSize) && value.fontSize >= 12 && value.fontSize <= 32 ? value.fontSize : defaults.fontSize,
      lineHeight: typeof value.lineHeight === "number" && value.lineHeight >= 1.4 && value.lineHeight <= 2.4 ? value.lineHeight : defaults.lineHeight,
      readMode: theme !== "eink" && value.readMode === "scroll" ? "scroll" : "page",
    };
  } catch { return { ...defaults }; }
}

export function saveReaderPreferences(value: ReaderPreferences, storage?: Pick<Storage, "setItem">) {
  try { (storage ?? window.localStorage).setItem(READER_PREFERENCES_KEY, JSON.stringify(value)); }
  catch { /* Reading remains available when browser storage is blocked or full. */ }
}
