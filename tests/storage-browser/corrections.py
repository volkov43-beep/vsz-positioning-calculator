"""Run the two independent acceptance cases against a production build, with --baseline for e01863f."""
import argparse
import json
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import fitz
from scenarios import (Browser, button, calculate, complete_report_fields, db, expand, historical, label, library, nav,
                       new_page, open_record, raw_field, record, save, save_report, snap, static_site)


def snapshots(p):
    return p.evaluate("""async () => {
      const req = indexedDB.open('vsz-positioning-calculator.trials');
      const db = await new Promise((ok, fail) => {req.onsuccess=()=>ok(req.result);req.onerror=fail});
      try {
        const rows = db.transaction('snapshots').objectStore('snapshots').getAll();
        return await new Promise((ok, fail) => {
          rows.onsuccess=()=>ok(rows.result.map(r=>JSON.parse(r.payloadJson)));rows.onerror=fail});
      } finally { db.close(); }
    }""")


def conflict(browser, profile, url, removed, baseline, evidence):
    c = browser.start(profile)
    a = new_page(c, url)
    name = 'Учебный конфликт Б.1'
    button(a, "Загрузить пример T06").click()
    label(a, name)
    if a.locator("#basic-metadata").count():
        complete_report_fields(a)
    save(a)
    parent = db(a, name)['value']['trial']['trialId']
    b = new_page(c, url)
    open_record(b, name)
    raw_field(a, 1, 'up', 1).fill('1,50')
    save(a)
    winner = db(a, name)['value']
    if removed:
        library(a)
        button(record(a, name), 'Удалить').click()
        button(a.get_by_role('dialog'), 'Удалить испытание').click()
        expect(record(a, name)).to_have_count(0)
    raw_field(b, 2, 'down', 4).fill('−0,00700')
    calculate(b)
    nav(b, 'Отчёт')
    report = b.locator('article[data-report-id]')
    run_id = report.get_attribute('data-run')
    report_id = report.get_attribute('data-report-id')
    button(b, 'Зафиксировать снимок отчёта').click()
    with b.expect_download() as d:
        button(b, 'Скачать отчёт PDF').click()
    with fitz.open(d.value.path()) as pdf:
        assert report_id in ''.join(page.get_text() for page in pdf)
    nav(b, 'Испытание')
    entry = historical(b).locator(f'[data-run-id="{run_id}"]')
    expand(entry)
    issues = entry.locator('details').filter(has=b.locator('summary', has_text='Выдачи'))
    expand(issues)
    expect(issues).to_contain_text('PDF передан браузеру')
    issue_ids = issues.locator('li').evaluate_all('els => els.map(e => e.dataset.eventId || null)')
    button(b, 'Сохранить испытание').click()
    expect(b.locator('.local-save-status')).to_contain_text('Конфликт редакций')
    button(b, 'Остаться с моими правками').click()
    expect(entry).to_contain_text(report_id)
    button(b, 'Разрешить конфликт').click()
    if not baseline:
        expect(b.locator('.local-conflict')).to_contain_text('Наблюдений в копии: 50')
        expect(b.locator('.local-conflict')).to_contain_text('расчётов: 1, отчётных снимков: 1, событий выдачи: 1')
        if evidence and not removed:
            snap(b, evidence, 'conflict-history', b.locator('.local-conflict'))
    button(b, 'Создать копию моих правок').click()
    expect(b.locator('.local-save-status')).to_contain_text('Сохранено в этом браузере' if baseline else 'Конфликт редакций')
    expect(raw_field(b, 2, 'down', 4)).to_have_value('−0,00700')
    rows = snapshots(b)
    fork, = [r for r in rows if r['trial']['trialId'] != parent]
    assert not fork['runs'] and not fork['reports']
    assert fork['trial']['inputs']['positions'][1]['observations']['down'][3]['raw'] == '−0,00700'
    assert [r for r in rows if r['trial']['trialId'] == parent] == ([] if removed else [winner])
    if baseline:
        expect(historical(b).locator('[data-run-id]')).to_have_count(0)
    else:
        expect(entry).to_contain_text(report_id)
        assert issue_ids[0] and issues.locator('li').get_attribute('data-event-id') == issue_ids[0]
        button(entry, 'Открыть исторический отчёт').click()
        expect(entry.locator(f'article[data-report-id="{report_id}"]')).to_be_visible()
        nav(b, 'Начало')
        dialog = b.get_by_role('dialog')
        expect(dialog).to_contain_text('расчётов: 1, отчётных снимков: 1, событий выдачи: 1')
        button(dialog, 'Остаться в испытании').click()
        expect(entry).to_contain_text(report_id)
        source_rows = entry.locator('details').filter(has=b.locator('summary', has_text='Исходные наблюдения попытки'))
        expand(source_rows)
        source_rows.get_by_role('combobox').select_option('p02')
        expect(source_rows).to_contain_text('−0,00700')
        if removed:
            nav(b, 'Начало')
            button(b.get_by_role('dialog'), 'Отказаться от правок и указанной истории').click()
            expect(b.get_by_role('dialog')).to_have_count(0)
            assert snapshots(b) == [fork]
    c.close()
    c = browser.start(profile)
    reopened = new_page(c, url)
    assert [r for r in snapshots(reopened) if r['trial']['trialId'] == fork['trial']['trialId']] == [fork]
    c.close()
    return dict(originalDeleted=removed, original=parent, copy=fork['trial']['trialId'], runId=run_id,
                reportId=report_id, issuance=issue_ids[0], historyAccessibleAfterCopy=not baseline, savedSource='−0,00700', observedPdfEvents=1,
                copyVerifiedAfterRestart=True, copyRuns=0, copyReports=0)


def canonical_digest(inputs):
    from hashlib import sha256
    return sha256(json.dumps(inputs, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def preview(p):
    return p.locator('.plan-table tbody tr').evaluate_all(
        "rows=>Object.fromEntries(rows.map(row=>[row.querySelector('th').textContent,row.querySelector('input').value]))")


def apply(p):
    button(p, 'Применить план').click()
    expect(p.locator('.plan-preview')).to_have_count(0)


def remove(p, pid):
    button(p, 'Удалить ' + pid).click()
    button(p.get_by_role('dialog'), 'Подтвердить').click()
    expect(p.locator(f'#{pid}-targetMm')).to_have_count(0)


def positions(browser, profile, url, baseline, evidence, transfer=None):
    title = 'Учебные исторические цели'
    c = browser.start(profile)
    p = new_page(c, url)
    button(p, 'Новый расчёт').click()
    label(p, title)
    button(p, 'Учебный план 40–960 мм').click()
    button(p, 'Предложить координаты').click()
    expect(p.get_by_role('textbox', name='Предложение plan-2, мм')).to_be_visible()
    p.locator('#plan-row-1').fill('211.00')
    button(p, 'Проверить правки').click()
    apply(p)
    for field in p.locator('input[id*="-raw-"]').all():
        field.fill('0')
    calculate(p)
    save_report(p)
    nav(p, 'Испытание')
    button(p, 'Добавить позицию').click()
    p.locator('#p06-targetMm').fill('990')
    fields = p.locator('input[id*="-raw-"]')
    assert fields.count() == 60
    for field in p.locator('input[id^="p06-raw-"]').all():
        field.fill('0')
    calculate(p)
    ids = save_report(p)
    original = db(p, title)['value']
    assert original['reports'][0]['reportSnapshot']['acceptedPlan']
    nav(p, 'Испытание')
    calculate(p)
    nav(p, 'Испытание')
    for pid in ['plan-2', 'p06']:
        for field in p.locator(f'input[id^="{pid}-raw-"]').all():
            field.fill('')
        remove(p, pid)
    button(p, 'Предложить координаты').click()
    expect(p.locator('#plan-row-1')).to_be_visible()
    before_restore = preview(p)
    assert ('plan-2' in before_restore) == baseline
    save(p)
    archived = db(p, title)['value']
    assert archived['runs'][:-1] == original['runs'] and archived['reports'] == original['reports']
    assert any(r['positionId'] == 'plan-2' for r in archived['runs'][-1]['inputSnapshot']['positions'])
    if transfer:
        c, p, profile, url = transfer(c, p)
    else:
        c.close()
        c = browser.start(profile)
        p = new_page(c, url)
        open_record(p, title)
    button(p, 'Добавить позицию').click()
    expect(p.locator('#p07-targetMm')).to_be_visible()
    remove(p, 'p07')
    button(p, 'Предложить координаты').click()
    expect(p.locator('#plan-row-1')).to_be_visible()
    selected = preview(p)
    coord = p.locator('#plan-row-1').input_value()
    new_id = next(k for k,v in selected.items() if v == coord)
    assert selected == before_restore
    assert coord != '211.00' and (new_id == 'plan-2') == baseline, selected
    if not baseline:
        button(p, 'Учебный план 40–960 мм').click()
        expect(p.locator('#plan-row-1')).to_have_value('261.250')
        assert 'plan-2' not in preview(p)
        button(p, 'Предложить координаты').click()
        expect(p.locator('#plan-row-1')).to_have_value(coord)
        assert preview(p) == selected
        if evidence:
            snap(p, evidence, 'historical-position-ids', p.locator('.plan-table'))
        p.locator('#plan-row-1').fill('222.0000')
        button(p, 'Проверить правки').click()
        expect(p.locator('#plan-row-1')).to_have_value('222.0000')
        apply(p)
        save(p)
        c.close()
        c = browser.start(profile)
        p = new_page(c, url)
        open_record(p, title)
        stored = db(p, title)['value']
        expect(p.locator(f'#{new_id}-targetMm')).to_have_value('222.0000')
        assert stored['runs'] == archived['runs'] and stored['reports'] == archived['reports']
        assert stored['trial']['inputRevision'] > original['trial']['inputRevision']
        assert stored['trial']['recordRevision'] != original['trial']['recordRevision']
        assert stored['trial']['planning']['receipt']['inputDigest'] == canonical_digest(stored['trial']['inputs'])
    c.close()
    return dict(historical='plan-2', historicalMm='211.00', proposed=new_id, proposedMm=coord,
                manuallyAdded='p07', editedMm=None if baseline else '222.0000',
                retainedHistoryAfterNewPlan=None if baseline else True, historicalRun=ids['data-run'], historicalReport=ids['data-report-id'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--site', required=True)
    parser.add_argument('--browser')
    parser.add_argument('--baseline', action='store_true')
    parser.add_argument('--evidence', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.evidence:
        args.evidence.mkdir(parents=True, exist_ok=True)
    results = {}
    with tempfile.TemporaryDirectory() as directory, static_site(args.site) as url, sync_playwright() as pw:
        b = Browser(pw, args)
        for removed in (False, True):
            results['deleted' if removed else 'updated'] = conflict(b, Path(directory)/str(removed), url, removed, args.baseline, args.evidence)
            print(results, flush=True)
        results['positions'] = positions(b, Path(directory)/'ids', url, args.baseline, args.evidence)
        assert not b.errors, b.errors
        results.update(baseline=args.baseline, browser=b.pw.chromium.name, pageErrors=b.errors)
    args.output.write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
