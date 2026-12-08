import assert from "node:assert/strict";
import { test } from "node:test";
import { load, plainTheme, tui } from "./harness.mjs";

const { Container, Editor, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences } = tui;
const { install, settings } = await load("src/patch.ts");
assert.equal(install(), undefined);

function setup(text, copyOnSelect = true) {
	const terminal = new Proxy({ columns: 40, rows: 20 }, { get: (t, k) => (k in t ? t[k] : () => {}) });
	const tui = new TuiAltScreen(terminal, false);
	tui.altScreenActive = true;
	tui.setCopyOnSelect(copyOnSelect);
	const clipboard = [];
	tui.copyTextToClipboard = async (value) => { clipboard.push(value); return true; };
	const editor = new Editor(tui, { borderColor: (s) => s, selectList: plainTheme }, { paddingX: 3 });
	editor.setText(text);
	tui.setFocus(editor);
	const editorDock = new Container();
	editorDock.addChild(editor);
	tui.setLayoutRoot(new VStack([
		{ component: new ScrollView(new Text("transcript"), { primary: true }), basis: 0, grow: 1, minSize: 1 },
		{ component: editorDock, shrink: 1, minSize: 3 },
		{ component: new Text("footer", 0, 0), shrink: 0 },
	]));
	tui.doRender();
	const row = (needle) => {
		const index = tui.getScreenLines().findIndex((line) => stripTerminalSequences(line).includes(needle));
		assert.notEqual(index, -1, `missing ${needle} in screen`);
		return index;
	};
	const drag = (x0, y0, x1, y1) => {
		tui.handleMouseEvent({ button: 0, x: x0, y: y0, release: false });
		tui.handleMouseEvent({ button: 32, x: x1, y: y1, release: false });
		tui.handleMouseEvent({ button: 0, x: x1, y: y1, release: true });
		tui.doRender();
		return clipboard.at(-1);
	};
	return { tui, editor, row, drag, clipboard };
}

test("draft drag copies typed spacing, not soft wraps or editor padding", () => {
	const text = "  **Draft**  with words that wrap over two rows here\n\n    tail  ";
	const { tui, editor, row, drag } = setup(text);
	const cursor = editor.getCursor();
	const first = row("  **Draft**");
	const last = row("    tail");
	assert.ok(last > first + 2);
	assert.equal(drag(39, last, 0, first), text);
	const rendered = tui.getScreenLines()[first];
	assert.equal(stripTerminalSequences(rendered.slice(0, rendered.indexOf("\x1b[7m"))), "   ");
	assert.deepEqual(editor.getCursor(), cursor);
	assert.equal(editor.getText(), text);
});

test("manual copy in a scrolled draft handles a partial wide-character selection", async () => {
	const text = "hidden\n".repeat(9) + "xx界abcdefghij klmnopqrst uvwxyz abcdefghijklmnopqrstuvwxyz\nlast";
	const { tui, row, drag, clipboard } = setup(text, false);
	assert.ok(tui.getScreenLines().filter((line) => line.includes("hidden")).length < 9);
	const first = row("xx界");
	const last = row("last");
	drag(6, first, 4, last); // second cell of 界, then two characters of "last"
	assert.deepEqual(clipboard, []);
	assert.equal(await tui.copyActiveSelectionToClipboard(), true);
	assert.deepEqual(clipboard, ["界abcdefghij klmnopqrst uvwxyz abcdefghijklmnopqrstuvwxyz\nla"]);
});

test("draft copy is literal in markdown mode and falls back when off or outside the editor", () => {
	const text = "**a literal draft that is wide enough to wrap**";
	const { row, drag } = setup(text);
	const first = row("**a literal");
	const last = row("wrap**");
	try {
		settings.mode = "markdown";
		assert.equal(drag(0, first, 39, last), text);
		assert.match(drag(0, first, 5, row("footer")), /\n.*footer$/);
		settings.mode = "off";
		assert.match(drag(0, first, 39, last), /^   .*\n/);
	} finally {
		settings.mode = "plain";
	}
});
