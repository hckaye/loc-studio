/*
 * ツールバーの部品「言語を選んで絞り込む」（ブラウザで動くモジュール）。
 * 表示中の言語を並べた選択欄を描き、言語を選ぶと、設定の options の条件式（where）の {language} をその言語の ID に置き換えて、
 * 絞り込みの条件式にする。「（選択しない）」に戻すと、条件式を外す。
 *
 * 設定の toolbar の options:
 *   label: 選択欄の前に出す名前（例: "未翻訳の言語"）
 *   where: 条件式のひな形（例: "text@{language} is empty"）
 *
 * お気に入り（設定の favorites）は決まった条件式を当てるのに対して、この部品は、選んだ言語で条件式を作る。
 */

const PLACEHOLDER = "{language}";

/** ひな形の {language} を、言語の ID に置き換えた条件式。 */
export function whereFor(template, languageId) {
  return String(template).split(PLACEHOLDER).join(languageId);
}

export default {
  render(element, ctx) {
    const template = typeof ctx.options.where === "string" ? ctx.options.where : "";
    const label = typeof ctx.options.label === "string" && ctx.options.label !== "" ? ctx.options.label : "言語で絞り込む";

    const select = document.createElement("select");
    select.className = "input small";
    select.setAttribute("aria-label", label);
    select.title = `言語を選ぶと、その言語について「${template}」の条件で行を絞り込む`;

    const none = document.createElement("option");
    none.value = "";
    none.textContent = `${label}（選択しない）`;
    select.append(none);
    for (const language of ctx.languages) {
      const option = document.createElement("option");
      option.value = language.id;
      option.textContent = `${label}: ${language.label}`;
      select.append(option);
    }
    // いまの条件式が、どれかの言語のひな形と同じなら、その言語を選んだ状態にする。
    const current = ctx.languages.find((language) => whereFor(template, language.id) === ctx.where.trim());
    select.value = current ? current.id : "";
    // ひな形のない設定では、選んでも何も起きないので、押せなくする。
    select.disabled = template === "";

    const onChange = () => ctx.setWhere(select.value === "" ? "" : whereFor(template, select.value));
    select.addEventListener("change", onChange);
    element.append(select);
    return () => select.removeEventListener("change", onChange);
  },
};
