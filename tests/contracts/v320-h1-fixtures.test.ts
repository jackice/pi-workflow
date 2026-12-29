import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { renderFixture, styleRows, TOKENS, type H1StyleRow } from '../../scripts/v320-h1-fixtures.mjs';

const dir = path.resolve('tests/fixtures/ui/v320');

function widthOf(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0x1f300 && code <= 0x1faff) ? 2 : 1;
  }
  return width;
}

function fixtureFileHashes(): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const name of readdirSync(dir).sort()) {
    const value = readFileSync(path.join(dir, name));
    hashes.set(name, createHash('sha256').update(value).digest('hex'));
  }
  return hashes;
}

test('[v320-h1] importing fixture reference renderer has no filesystem side effects', () => {
  const before = fixtureFileHashes();
  execFileSync(process.execPath, ['-e', "import('./scripts/v320-h1-fixtures.mjs')"], { cwd: path.resolve('.') });
  const after = fixtureFileHashes();
  assert.deepEqual([...after.entries()], [...before.entries()]);
});

test('[v320-h1] V01–V15 fixtures, render-path snapshots and semantic style spans are consistent', () => {
  const tokens = JSON.parse(readFileSync(path.join(dir, 'tokens.json'), 'utf8'));
  assert.deepEqual(tokens, TOKENS);
  assert.equal(tokens.fixture, true);
  assert.equal(Object.keys(tokens.icons).length, 8);
  assert.equal(Object.keys(tokens.status).length, 17);
  assert.deepEqual(tokens.sizes.widths, [30, 50, 80, 120, 160]);
  assert.equal(tokens.uiIconSchema.defaultKey, 'workflow');
  assert.equal(tokens.uiIconSchema.rejectUnknownFields, true);
  assert.equal(tokens.spacing.selectedPrefixCells, 2);
  assert.equal(tokens.spacing.statusGlyphCells, 1);
  assert.deepEqual(tokens.sizes.hudWidthSegments, [[1, 29], [30, 69], [70, 99], [100, 160]]);
  for (let index = 1; index <= 15; index += 1) {
    const id = `v${String(index).padStart(2, '0')}`;
    const fixturePath = path.join(dir, `${id}.json`);
    assert.equal(existsSync(fixturePath), true, `missing fixture ${id}`);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    assert.equal(fixture.fixture, true);
    assert.equal(fixture.id.toUpperCase(), id.toUpperCase());
    assert.ok(Array.isArray(fixture.scenarios) && fixture.scenarios.length > 0, `${id} scenarios`);
    assert.ok(Array.isArray(fixture.snapshots) && fixture.snapshots.length === fixture.scenarios.length, `${id} snapshots`);
    for (const snap of fixture.snapshots) {
      const scenario = fixture.scenarios.find((entry: { id: string }) => entry.id === snap.scenario);
      assert.ok(scenario, `${id} scenario ${snap.scenario}`);
      const snapPath = path.join(dir, snap.file);
      const stylePath = path.join(dir, snap.styleFile);
      assert.equal(existsSync(snapPath), true, `missing snapshot ${snap.file}`);
      assert.equal(existsSync(stylePath), true, `missing style ${snap.styleFile}`);
      const text = readFileSync(snapPath, 'utf8');
      const style = JSON.parse(readFileSync(stylePath, 'utf8'));
      const rendered = renderFixture(fixture, scenario, tokens);
      assert.equal(text, `${rendered.join('\n')}${rendered.length > 0 ? '\n' : ''}`, `${snap.file} must match reference render path`);
      assert.equal(style.fixtureId, fixture.id);
      assert.equal(style.scenario, snap.scenario);
      assert.equal(style.width, snap.width);
      assert.equal(style.height, snap.height);
      assert.equal(style.profile, snap.profile);
      assert.equal(style.theme, fixture.theme);
      assert.equal(style.time, fixture.time);
      assert.equal(style.plainTextFile, snap.file);
      const expectedRows: H1StyleRow[] = styleRows(rendered, fixture, scenario, tokens);
      assert.deepEqual(style.rows.map((row: { row: number; text: string }) => ({ row: row.row, text: row.text })), expectedRows.map((row: H1StyleRow) => ({ row: row.row, text: row.text })), `${snap.styleFile} rows`);
      assert.equal(style.rows.length, rendered.length, `${snap.styleFile} row count`);
      for (const row of style.rows as Array<{ row: number; text: string; spans: Array<{ start: number; end: number; tone: string; bold: boolean; role: string }> }>) {
        assert.ok(Array.isArray(row.spans), `${snap.styleFile} row ${row.row} spans`);
        if (row.text.length === 0) { assert.equal(row.spans.length, 0); continue; }
        let cursor = 0;
        for (const span of row.spans) {
          assert.equal(span.start, cursor, `${snap.styleFile} row ${row.row} contiguous span`);
          assert.ok(span.end > span.start && span.end <= row.text.length, `${snap.styleFile} row ${row.row} span range`);
          assert.ok(['text', 'muted', 'accent', 'success', 'warning', 'error', 'border'].includes(span.tone), `${snap.styleFile} tone ${span.tone}`);
          cursor = span.end;
        }
        assert.equal(cursor, row.text.length, `${snap.styleFile} row ${row.row} spans cover full line`);
        assert.deepEqual(row.spans, expectedRows[row.row]?.spans, `${snap.styleFile} row ${row.row} semantic spans`);
        const boxLine = /^[╭╰├│+]/u.test(row.text);
        if (!boxLine) {
          assert.equal(row.spans.some((span: { role: string }) => span.role === 'frame'), false, `${snap.styleFile} row ${row.row} ordinary text must not be frame`);
        }
      }
      for (const line of rendered) {
        assert.ok(widthOf(line) <= snap.width, `${snap.file} row exceeds ${snap.width}: ${widthOf(line)} ${line}`);
      }
    }
  }
});

test('[v320-h1] V02/V03/V06/V07/V08/V10/V13/V14/V15 freeze branch, width, border and semantic glyph contracts', () => {
  const load = (id: string) => JSON.parse(readFileSync(path.join(dir, `${id.toLowerCase()}.json`), 'utf8'));
  const v02 = load('V02');
  assert.deepEqual(v02.scenarios.map((entry: { id: string }) => entry.id), ['use', 'pin']);
  assert.match(readFileSync(path.join(dir, 'v02-pin.snap'), 'utf8'), /Pinned/u);
  const v03 = load('V03');
  assert.deepEqual(v03.scenarios.map((entry: { id: string }) => entry.id), ['w120', 'w80', 'w50', 'w30', 'ascii-w30', 'w160']);
  assert.match(readFileSync(path.join(dir, 'v03-w50.snap'), 'utf8'), /Draft/u);
  assert.match(readFileSync(path.join(dir, 'v03-ascii-w30.snap'), 'utf8'), /W Writing \| \* Draft/u);
  const v07Lines = readFileSync(path.join(dir, 'v07-dashboard.snap'), 'utf8').trimEnd().split('\n');
  assert.equal(v07Lines.length, 17);
  assert.equal(v07Lines.every((line) => widthOf(line) === 120), true, 'V07 all rows must be exactly 120 cells');
  assert.match(v07Lines[3] ?? '', /^├─+┬─+┤$/u);
  assert.match(v07Lines[4] ?? '', /^│ Flow\s+│ Stage \/ Research/u);
  assert.match(v07Lines[5] ?? '', /│ › ✓ Research/u);
  assert.match(v07Lines[9] ?? '', /│   ◉ Editorial Review/u);
  const v07Style = JSON.parse(readFileSync(path.join(dir, 'v07-dashboard.style.json'), 'utf8'));
  const selectedSpan = v07Style.rows[5].spans.find((span: { role: string }) => span.role === 'selected');
  assert.ok(selectedSpan && selectedSpan.tone === 'accent' && selectedSpan.bold === true);
  const activeSpan = v07Style.rows[9].spans.find((span: { role: string }) => span.role === 'glyph:running');
  assert.ok(activeSpan && activeSpan.tone === 'accent' && activeSpan.bold === true);
  assert.equal(v07Style.rows[15].spans.some((span: { role: string }) => span.role === 'glyph:unknown'), false, 'footer ? Help is not unknown status');
  const v06Style = JSON.parse(readFileSync(path.join(dir, 'v06-blocked.style.json'), 'utf8'));
  assert.deepEqual(v06Style.rows[0].spans.find((span: { role: string }) => span.role.startsWith('glyph:'))?.tone, 'warning');
  const v10Style = JSON.parse(readFileSync(path.join(dir, 'v10-repair.style.json'), 'utf8'));
  assert.deepEqual(v10Style.rows[0].spans.find((span: { role: string }) => span.role.startsWith('glyph:'))?.tone, 'error');
  const v08Lines = readFileSync(path.join(dir, 'v08-tasks.snap'), 'utf8').trimEnd().split('\n');
  assert.equal(v08Lines.filter((line) => line.includes('Implement')).length, 3, 'V08 stages Implement+task2 Implementation only once each');
  assert.equal(v08Lines.filter((line) => line.includes('2 active tasks')).length, 1);
  assert.ok(v08Lines.includes('◉ Implement                    2 active tasks'));
  const v03Style = JSON.parse(readFileSync(path.join(dir, 'v03-w120.style.json'), 'utf8'));
  assert.equal(v03Style.rows[0].spans.some((span: { role: string }) => span.role === 'frame'), false);
  assert.equal(v03Style.rows[1].spans.some((span: { role: string }) => span.role === 'frame'), false);
  const v03AsciiStyle = JSON.parse(readFileSync(path.join(dir, 'v03-ascii-w30.style.json'), 'utf8'));
  assert.equal(v03AsciiStyle.rows.every((row: { spans: Array<{ role: string }> }) => row.spans.every((span) => span.role !== 'frame')), true);
  const v10Style2 = JSON.parse(readFileSync(path.join(dir, 'v10-repair.style.json'), 'utf8'));
  assert.equal(v10Style2.rows[1].spans.some((span: { role: string }) => span.role === 'frame'), false);
  assert.equal(v10Style2.rows[3].spans.some((span: { role: string }) => span.role === 'frame'), false);
  const v14Style = JSON.parse(readFileSync(path.join(dir, 'v14-history.style.json'), 'utf8'));
  assert.equal(v14Style.rows.every((row: { spans: Array<{ role: string }> }) => row.spans.every((span) => span.role !== 'frame')), true);
  const v08 = load('V08');
  assert.equal(v08.progress.total, v08.compiledPlan.stages.length);
  assert.equal(v08.progress.passed, 5);
  const v09 = load('V09');
  assert.deepEqual(v09.progress, { passed: 0, total: 3 });
  const v13 = load('V13');
  assert.deepEqual(v13.scenarios.map((entry: { id: string }) => entry.id), ['finalizing', 'recovering', 'cancelled', 'completed']);
  const v15 = load('V15');
  assert.deepEqual(v15.scenarios.map((entry: { id: string }) => entry.id), ['active', 'no-active', 'unavailable']);
  assert.match(readFileSync(path.join(dir, 'v15-no-active.snap'), 'utf8'), /No active workflow\./u);
  assert.match(readFileSync(path.join(dir, 'v15-unavailable.snap'), 'utf8'), /Workflow status unavailable/u);
  const v14 = load('V14');
  assert.equal(v14.selectedRevision, 1);
  assert.match(readFileSync(path.join(dir, 'v14-history.snap'), 'utf8'), /Selected revision: 1/u);
  const v05 = load('V05');
  assert.equal(v05.time, '04:21');
  assert.equal(readFileSync(path.join(dir, 'v01-native.snap'), 'utf8'), '');
});
