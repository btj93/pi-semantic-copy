import { type Component, Container, Editor, sliceByColumn, stripTerminalSequences } from "@earendil-works/pi-tui";
import { original, type Point, type Sel } from "./screen.ts";

interface Rect { x: number; y: number; width: number; height: number }
interface LayoutBox {
	component: Component;
	rect: Rect;
	clip: Rect;
	children: readonly LayoutBox[];
	lineOffset?: number;
	scrollView?: unknown;
}

const contains = (rect: Rect, point: Point) =>
	point.col >= rect.x && point.col < rect.x + rect.width && point.row >= rect.y && point.row < rect.y + rect.height;

function editorAt(box: LayoutBox, sel: Sel): { box: LayoutBox; editor: Editor } | undefined {
	if (box.scrollView || !contains(box.clip, sel.start) || !contains(box.clip, sel.end)) return;
	// shortcut: supports Pi's direct editor or single-child editor dock; other wrappers keep native copy.
	const component = box.component instanceof Container && box.component.children.length === 1
		? box.component.children[0]
		: box.component;
	if (component instanceof Editor) return { box, editor: component };
	for (const child of box.children) {
		const hit = editorAt(child, sel);
		if (hit) return hit;
	}
}

interface VisualLine { logicalLine: number; startCol: number; length: number }
interface EditorLayout {
	lastWidth: number;
	scrollOffset: number;
	renderedVisibleLineCount: number;
	buildVisualLineMap?: (width: number) => readonly VisualLine[];
}

export function draftSelection(tui: any, sel: Sel, screen: readonly string[], root?: LayoutBox) {
	if (!root || sel.start.scrollView || tui.hasOverlay()) return;
	const hit = editorAt(root, sel);
	if (!hit) return;
	const { box, editor } = hit;
	// Use the same row map as Pi's mouse cursor hit-testing (including the editor's internal scroll).
	const layout: EditorLayout = Object(editor);
	if (typeof layout.buildVisualLineMap !== "function") return;
	const firstRow = box.rect.y - (box.lineOffset ?? 0) + 1; // Skip the top border.
	if (sel.start.row < firstRow || !(sel.end.row < firstRow + layout.renderedVisibleLineCount)) return;
	const lines = editor.getLines();
	const visual = layout.buildVisualLineMap(layout.lastWidth);
	const padding = Math.min(editor.getPaddingX(), Math.floor((box.rect.width - 1) / 2));
	const x = box.rect.x + padding;
	const local = { start: { ...sel.start, col: sel.start.col - x }, end: { ...sel.end, col: sel.end.col - x } };
	const columns = original(tui, "getSelectionColumns");
	const ranges = new Map<number, { start: number; end: number }>();
	let text = "";
	let previousLine: number | undefined;
	for (let row = sel.start.row; row <= sel.end.row; row++) {
		const entry = visual[layout.scrollOffset + row - firstRow];
		if (!entry) return;
		const chunk = lines[entry.logicalLine]?.slice(entry.startCol, entry.startCol + entry.length);
		if (chunk === undefined) return;
		const drawn = stripTerminalSequences(sliceByColumn(screen[row] ?? "", x, box.rect.width - padding, true));
		if (drawn.trimEnd() !== chunk.trimEnd()) return;
		const { start, end } = columns(chunk, row, local);
		ranges.set(row, { start: x + start, end: x + end });
		if (previousLine !== undefined && previousLine !== entry.logicalLine) text += "\n";
		text += sliceByColumn(chunk, start, Math.max(0, end - start), true);
		previousLine = entry.logicalLine;
	}
	return { text, ranges };
}
