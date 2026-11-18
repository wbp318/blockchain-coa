// The reader's language, for every component: the strings are in strings.ts.
import { createContext, useContext } from "react";
import { type Lang, STRINGS, type Strings } from "./strings.ts";

export { type Lang, pickLang, STRINGS, type Strings } from "./strings.ts";

export const LangContext = createContext<{ lang: Lang; t: Strings; setLang(l: Lang): void }>({
  lang: "en",
  t: STRINGS.en,
  setLang: () => {},
});

export const useT = () => useContext(LangContext);
