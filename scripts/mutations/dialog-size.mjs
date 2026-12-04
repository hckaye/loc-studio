// 壊し方の一覧: ダイアログの大きさを端のドラッグで変えること（窓より大きくしない、覚える、元に戻す）、
// 開いた直後の変更の確認（比べる基準を取る）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/dialog-size.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「離したときに、描き直す前の大きさを覚える」（Dialog.tsx の latest を、描いた状態から読む）: 画面のテストは、
//   マウスの動きのたびに描き直すので、結果が変わらない。本物のブラウザでの確認
//   （apps/web/scripts/browser-check.mjs の「ダイアログの大きさ」。閉じて開き直した大きさ）が確かめる。
const SIZE = "apps/web/lib/client/dialog-size.ts";
const SIZE_TEST = "apps/web/lib/client/dialog-size.test.ts";
const DIALOG = "apps/web/components/Dialog.tsx";
const DIALOG_TEST = "apps/web/components/Dialog.test.tsx";
const STUDIO = "apps/web/components/Studio.tsx";
const OPEN_TEST = "apps/web/components/cell-open.test.tsx";

export default [
  // ---- ドラッグ中の大きさ
  { name: "右の端を動かした分だけ（2 倍にせずに）幅を変える", file: SIZE, from: "out.width = clamp(2 * (rect.left + rect.width + (pointer.x - start.x) - cx),", to: "out.width = clamp(rect.width + (pointer.x - start.x),", tests: SIZE_TEST },
  { name: "左の端を、右の端と同じ向きに扱う", file: SIZE, from: "out.width = clamp(2 * (cx - (rect.left + (pointer.x - start.x))),", to: "out.width = clamp(2 * (rect.left + rect.width + (pointer.x - start.x) - cx),", tests: SIZE_TEST },
  { name: "下の端で、高さを変えない", file: SIZE, from: '  if (edge === "s" || edge === "se" || edge === "sw") out.height', to: '  if (edge === "se" || edge === "sw") out.height', tests: SIZE_TEST },
  { name: "置ける場所より大きくできる", file: SIZE, from: "Math.round(Math.max(Math.min(min, max), Math.min(value, max)))", to: "Math.round(Math.max(Math.min(min, max), value))", tests: SIZE_TEST },
  { name: "いちばん小さい大きさより、小さくできる", file: SIZE, from: "Math.round(Math.max(Math.min(min, max), Math.min(value, max)))", to: "Math.round(Math.min(value, max))", tests: SIZE_TEST },
  { name: "窓がいちばん小さい大きさより小さくても、いちばん小さい大きさにする（窓からはみ出す）", file: SIZE, from: "Math.round(Math.max(Math.min(min, max), Math.min(value, max)))", to: "Math.round(Math.max(min, Math.min(value, max)))", tests: SIZE_TEST },
  // ---- 保存してあった大きさ、付ける CSS
  { name: "保存してあった、0 や負の大きさを使う", file: SIZE, from: "Number.isFinite(v) && v > 0 ?", to: "Number.isFinite(v) ?", tests: SIZE_TEST },
  { name: "保存してあった、数でない大きさを使う", file: SIZE, from: 'typeof v === "number" && Number.isFinite(v) && v > 0 ?', to: "v ?", tests: SIZE_TEST },
  { name: "覚えた幅を、窓に収めずに付ける", file: SIZE, from: "{ width: `min(${size.width}px, 100%)` }", to: "{ width: `${size.width}px` }", tests: SIZE_TEST },
  { name: "覚えた高さを、窓に収めずに付ける", file: SIZE, from: "{ height: `min(${size.height}px, 100%)` }", to: "{ height: `${size.height}px` }", tests: SIZE_TEST },
  // ---- ダイアログ
  { name: "動かさずに離しても、大きさを覚える", file: DIALOG, from: "      if (latest !== base) sizes.set(key, latest);", to: "      sizes.set(key, latest);", tests: DIALOG_TEST },
  { name: "離しても、大きさを覚えない", file: DIALOG, from: "      if (latest !== base) sizes.set(key, latest);", to: "", tests: DIALOG_TEST },
  { name: "右ボタンでも、大きさの変更を始める", file: DIALOG, from: "    if (e.button !== 0 || !el || !backdrop) return;", to: "    if (!el || !backdrop) return;", tests: DIALOG_TEST },
  { name: "ダブルクリックで元に戻しても、覚えた大きさを消さない", file: DIALOG, from: "    setSize(undefined);\n    sizes.set(key, undefined);", to: "    setSize(undefined);", tests: DIALOG_TEST },
  { name: "覚えた大きさを、形を確かめずに使う", file: DIALOG, from: "useState<DialogSize | undefined>(() => dialogSizeOf(sizes.get(key)));", to: "useState<DialogSize | undefined>(() => sizes.get(key));", tests: `${DIALOG_TEST} ${OPEN_TEST}` },
  { name: "大きさを、ダイアログの種類（sizeKey）で分けない", file: DIALOG, from: '  const key = sizeKey ?? className ?? "dialog";', to: '  const key = className ?? "dialog";', tests: DIALOG_TEST },
  { name: "ダイアログが閉じても、ドラッグを止めない", file: DIALOG, from: "  useEffect(() => () => stopResize.current?.(), []);\n", to: "", tests: DIALOG_TEST },
  { name: "離したあとも、マウスの動きで大きさを変える", file: DIALOG, from: '      window.removeEventListener("mousemove", onMove);\n', to: "", tests: DIALOG_TEST },
  { name: "取っ手を押すと、背景を押したことになる（ダイアログが閉じる）", file: DIALOG, from: "    e.preventDefault();\n    e.stopPropagation();\n    const r = el.getBoundingClientRect();", to: "    escRef.current();\n    const r = el.getBoundingClientRect();", tests: DIALOG_TEST },
  // ---- 画面の状態として覚える
  { name: "ダイアログの大きさを、画面の状態に入れない", file: STUDIO, from: "          if (size) next[key] = size;\n", to: "", tests: OPEN_TEST },
  { name: "元に戻したダイアログの大きさを、画面の状態から消さない", file: STUDIO, from: "          else delete next[key];\n", to: "", tests: OPEN_TEST },
  // ---- 開いた直後の変更の確認
  { name: "開いた直後には、変更を確かめない（最初の確認を、数秒後にする）", file: STUDIO, from: "    poll();\n    const t = setInterval(poll, POLL_MS);", to: "    const t = setInterval(poll, POLL_MS);", tests: OPEN_TEST },
];
