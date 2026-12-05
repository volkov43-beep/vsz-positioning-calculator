"""MEETING-04В. Exercise actual local file inputs, downloads, native IDB and PDF in disposable profiles."""
import argparse
import copy
import hashlib
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

import fitz
from playwright.sync_api import expect, sync_playwright
from scenarios import (Browser, button, calculate, complete_report_fields, db, expand, historical, label, metadata, nav,
                       new_page, open_record, raw_field, save, snap, static_site, stores)

ROOT = Path(__file__).resolve().parents[2]
SUFFIX = '.vsz-trial.json'
MARKUP = '<b>Учебный стенд</b> · <script type="text/plain">образец</script> · https://example.invalid/схема'
OPEN = 'Открыть для редактирования'
COPY = 'Открыть отдельную копию исходников'
SAME = 'Открыть существующую запись'
DISCARD = 'Отказаться от несохранённых правок и истории, открыть файл'
HANDOFF = 'Файл испытания передан браузеру для скачивания'


def canonical(value):
    # These synthetic JSON objects contain only BMP member names and safe integer numbers.
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def seal(envelope):
    content = {key: envelope[key] for key in ('format', 'formatVersion', 'payload')}
    return canonical({**content, 'integrity': {'algorithm': 'SHA-256', 'digest': digest(content)}})


def checked(path):
    raw = path.read_bytes()
    envelope = json.loads(raw.decode('utf-8', errors='strict'))
    assert raw == seal(envelope) and envelope['formatVersion'] == '1.0'
    return envelope


def pick(page, path):
    with page.expect_file_chooser() as event:
        button(page, 'Открыть файл испытания').click()
    event.value.set_files(str(path))


def preview(page, path):
    pick(page, path)
    dialog = page.get_by_role('dialog', name='Предпросмотр файла испытания')
    expect(dialog.get_by_text('Контрольная сумма совпадает', exact=True)).to_be_visible(timeout=20000)
    return dialog


def enter(page, path, action=OPEN):
    button(preview(page, path), action).click()
    expect(page.locator('#positions')).to_be_visible()
    expect(page.locator('dialog[open]')).to_have_count(0)


def issue_download(page, destination, sources=False, *, opener='Скачать файл испытания', screenshot=None):
    button(page, opener).click()
    dialog = page.get_by_role('dialog', name='Скачать файл испытания')
    if sources:
        dialog.get_by_role('radio', name='Только исходные данные').check()
    if screenshot:
        snap(page, screenshot, 'export-preview', dialog)
    with page.expect_download(timeout=20000) as pending:
        # The historical baseline is also opened by targeted_corrections.py --baseline.
        dialog.get_by_role('button', name=re.compile('^(Скачать файл испытания|Скачать JSON)$')).click()
    download = pending.value
    assert not download.failure()
    name = download.suggested_filename
    assert re.fullmatch(r'VSZ_Trial_[\w-]+_\d{4}-\d\d-\d\d_rev-\d+\.vsz-trial\.json', name), name
    download.save_as(destination)
    expect(page.get_by_text(HANDOFF, exact=True)).to_be_visible()
    return checked(destination)


def active_fields(page):
    return page.locator('input[id*="-raw-"]').evaluate_all(
        'fields => Object.fromEntries(fields.map(f=>[f.id,f.value]))')


def field_values(trial):
    return {f"{row['positionId']}-raw-{direction}-{obs['repeat']}": obs['raw'] or ''
            for row in trial['inputs']['positions'] for direction in ('up','down') for obs in row['observations'][direction]}


def fix_pdf(page, destination):
    nav(page, 'Отчёт')
    report = page.locator('article[data-report-id]')
    expect(report).to_be_visible()
    if button(page, "Заполнить недостающие сведения").count():
        nav(page, "Испытание")
        complete_report_fields(page)
        nav(page, "Отчёт")
        expect(report).to_be_visible()
    run_id, report_id = report.get_attribute('data-run'), report.get_attribute('data-report-id')
    button(page, 'Зафиксировать снимок отчёта').click()
    with page.expect_download(timeout=20000) as pending:
        button(page, 'Скачать отчёт PDF').click()
    pending.value.save_as(destination)
    with fitz.open(destination) as document:
        text = '\n'.join(page.get_text() for page in document)
        assert report_id in text
        return run_id, report_id, len(document)


def partial_seed(work):
    envelope = json.loads((ROOT/'docs/meeting-04/examples/synthetic-draft.json').read_text())
    trial = envelope['payload']['trial']
    trial['reportMeta']['title'] = MARKUP
    rows = trial['inputs']['positions']
    # A second position and a reordered direction demonstrate that units belong to addressed observations.
    second = copy.deepcopy(rows[0])
    second['positionId'] = 'qa02'
    second['targetMm'] = '200,000'
    rows.append(second)
    expected = ['-0,00100','0','-0','abc','1e-','',' ','1e-12',None,'+0.000']
    for index, obs in enumerate(rows[0]['observations']['up'] + rows[0]['observations']['down']):
        obs.update(raw=expected[index], sourceUnit='mm' if index % 2 == 0 else 'um')
    rows[0]['observations']['down'].reverse()
    path = work / ('seed' + SUFFIX)
    path.write_bytes(seal(envelope))
    return path, trial


def drafts(browser, work, urls, files):
    c = browser.start(work/'drafts')
    p = new_page(c, urls['normal'])
    button(p, 'Новый расчёт').click()
    empty = issue_download(p, files/('empty'+SUFFIX), sources=True)
    assert not empty['payload']['runs'] and all(v == '' for v in field_values(empty['payload']['trial']).values())
    source, original = partial_seed(work)
    enter(p, source)
    assert active_fields(p) == field_values(original)
    assert p.locator('script[type="text/plain"]').count() == 0
    detail = p.locator('#meta-title')
    metadata(p, 'trial')
    expect(detail).to_have_value(MARKUP)
    out = issue_download(p, files/('partial'+SUFFIX), sources=True)
    assert out['payload']['trial'] == original
    long_raw = '0.' + '0'*4094
    p.locator('#qa02-raw-up-2').fill(long_raw)
    long_file = files/('long-4096'+SUFFIX)
    large = issue_download(p, long_file)
    assert large['payload']['trial']['inputs']['positions'][-1]['observations']['up'][1]['raw'] == long_raw
    assert len(long_raw) == 4096
    c.close()
    c = browser.start(work/'draft-destination')
    p = new_page(c, urls['pages'])
    enter(p, long_file)
    assert active_fields(p) == field_values(large['payload']['trial'])
    assert issue_download(p, work/('long-repeat'+SUFFIX)) == large
    save(p)
    assert db(p, MARKUP)['value'] == large['payload']
    c.close()
    return {'roundTrip': ['-0,00100','0','-0','abc','1e-','',' ','1e-12',None],
            'rawLength': len(long_raw), 'sourceUnits': ['mm','um'], 'rawOrderAndUnitsEqual': True, 'passiveMarkup': True}


def make_history(browser, work, urls, files, evidence):
    c = browser.start(work/'origin')
    p = new_page(c, urls['normal'])
    button(p, 'Загрузить пример T06').click()
    label(p, 'Учебный перенос T06')
    p.locator('#meta-number').fill('УЧ-Ф-01')
    metrics = calculate(p)
    assert [metrics[k] for k in ('B','Bbar','M')] == ['4','0.8','2']
    run_id, report_id, pages = fix_pdf(p, work/'source.pdf')
    # Record the history in IDB before changing only report metadata. File export must use live inputs.
    save(p)
    older = db(p, 'Учебный перенос T06')['value']
    nav(p, 'Испытание')
    metadata(p, 'trial')
    p.locator('#meta-number').fill('УЧ-Ф-02')
    bare = issue_download(p, files/('t06-sources'+SUFFIX), sources=True)
    full = issue_download(p, files/('t06-history'+SUFFIX), screenshot=evidence)
    payload = full['payload']
    assert bare['payload']['trial'] == payload['trial'] and bare['payload']['runs'] == bare['payload']['reports'] == []
    assert older['trial']['recordRevision'] != payload['trial']['recordRevision']
    assert older['trial']['inputRevision'] == payload['trial']['inputRevision']
    assert older['reports'] == payload['reports'] and older['runs'] == payload['runs']
    r = payload['reports'][0]
    assert r['runId'] == run_id and r['reportId'] == report_id and r['issuances'][0]['action'] == 'pdf-handed-to-browser'
    assert r['reportSnapshot']['record']['reportMeta']['number'] == 'УЧ-Ф-01'
    assert payload['trial']['reportMeta']['number'] == 'УЧ-Ф-02'
    assert db(p, 'Учебный перенос T06')['value'] == older
    expect(p.locator('.local-save-status')).to_contain_text('Есть несохранённые изменения')
    c.close()
    return {'sourceRun':run_id, 'sourceReport':report_id, 'sourcePages':pages, 'initialMetrics':metrics}


def transfer(browser, work, urls, files, evidence, source):
    full = files/('t06-history'+SUFFIX)
    expected = checked(full)['payload']
    trial = expected['trial']
    c = browser.start(work/'receiver')
    p = new_page(c, urls['pages'])
    before = len(browser.requests)
    d = preview(p, full)
    snap(p, evidence, 'import-preview', d)
    button(d, OPEN).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert active_fields(p) == field_values(trial) and len(active_fields(p)) == 50
    nav(p, 'Отчёт')
    expect(p.get_by_role('heading', name='Нет актуального результата')).to_be_visible()
    nav(p, 'Испытание')
    entry = historical(p).locator(f"[data-run-id='{source['sourceRun']}']")
    expand(entry)
    expect(entry.locator('[data-history-metric="B"]')).to_have_attribute('value','4')
    button(entry, 'Открыть исторический отчёт').click()
    old_report = entry.locator(f"article[data-report-id='{source['sourceReport']}']")
    expect(old_report).to_contain_text('УЧ-Ф-01')
    assert 'УЧ-Ф-02' not in old_report.inner_text()
    snap(p, evidence, 'restored-trial', entry.locator('summary').first)
    target = p.locator('#p03-targetMm')
    target.fill('777')
    target.press('Enter')
    expect(target).to_have_value(trial['inputs']['positions'][2]['targetMm'])
    button(p,'Удалить p03').click()
    expect(p.locator('#position-block-message')).to_contain_text('Удаление заблокировано')
    assert field_values(trial) == active_fields(p)
    save(p)
    assert db(p, 'Учебный перенос T06')['value'] == expected
    # Identical file uses the same local entry, including its storageVersion.
    known = db(p, 'Учебный перенос T06')
    enter(p, full, SAME)
    assert db(p, 'Учебный перенос T06') == known
    fresh = calculate(p)
    assert fresh == source['initialMetrics']
    run, report, pages = fix_pdf(p, work/'fresh.pdf')
    assert run != source['sourceRun'] and report != source['sourceReport']
    with fitz.open(work/'fresh.pdf') as pdf:
        assert 'УЧ-Ф-02' in ''.join(page.get_text() for page in pdf)
    nav(p, 'Испытание')
    raw_field(p,3,'up',5).fill('0')
    nav(p,'Отчёт')
    expect(p.get_by_role('heading', name='Нет актуального результата')).to_be_visible()
    nav(p,'Испытание')
    zeros = calculate(p)
    assert list(zeros.values()) == ['0']*12
    updated = issue_download(p, work/('transfer-zeros'+SUFFIX))['payload']
    assert updated['runs'][0] == expected['runs'][0] and updated['reports'][0] == expected['reports'][0]
    assert updated['runs'][-1]['inputDigest'] == digest(updated['trial']['inputs'])
    assert updated['trial']['inputRevision'] == trial['inputRevision'] + 1
    requests = [r for r in browser.requests[before:] if r[1].startswith(('http:', 'https:'))]
    assert not requests, requests
    c.close()
    c = browser.start(work/'offline-file')
    c.add_init_script("""Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Disabled in QA','SecurityError')}})""")
    p = new_page(c, urls['standalone'])
    with p.expect_file_chooser() as event:
        button(p,'Открыть файл испытания').click()
    event.value.set_files(str(work/('transfer-zeros'+SUFFIX)))
    d = p.get_by_role('dialog')
    expect(d.get_by_text('Контрольная сумма совпадает', exact=True)).to_be_visible(timeout=20000)
    expect(d).to_contain_text('Локальное хранилище недоступно')
    button(d,OPEN).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert active_fields(p) == field_values(updated['trial'])
    portable = work/('back-from-file-url'+SUFFIX)
    assert issue_download(p, portable)['payload'] == updated
    c.close()
    c = browser.start(work/'return')
    p = new_page(c, urls['normal'])
    enter(p,portable)
    assert active_fields(p) == field_values(updated['trial'])
    assert calculate(p) == zeros
    c.close()
    return {'profiles':'independent Chromium user-data directories', 'directions':['normal → Pages prefix','Pages prefix → file URL','file URL → normal'],
            'observationsCompared':50,'historicalReportNumber':'УЧ-Ф-01','currentReportNumber':'УЧ-Ф-02',
            'freshRun':run,'freshReport':report,'freshPages':pages,'metrics':fresh,'zeros':zeros,
            'httpRequestsDuringFileExchangeCalculationPdf':requests, 'withoutIndexedDB':True,
            'measuredPositionEditAndDeletionBlocked':True}


def make_negative_cases(full_path):
    envelope = checked(full_path)
    cases = {}
    def changed(key, edit, code='FILE_STRUCTURE'):
        value = copy.deepcopy(envelope)
        edit(value['payload'])
        cases[key] = (seal(value), code)
    def change_first(key, value):
        changed(key, lambda p: p['trial']['inputs']['positions'][0]['observations']['up'][0].update(raw=value))
    change_first('object-observation', {'raw':'0'})
    change_first('number-observation', 0)
    changed('duplicate-position', lambda p: p['trial']['inputs']['positions'][1].update(positionId='p01'))
    changed('duplicate-repeat', lambda p: p['trial']['inputs']['positions'][0]['observations']['up'][1].update(repeat=1))
    changed('sixth-repeat', lambda p: p['trial']['inputs']['positions'][0]['observations']['up'].append(
        {'repeat':6,'raw':'0','sourceUnit':'um'}))
    changed('unknown-direction', lambda p: p['trial']['inputs']['positions'][0]['observations'].update(other=[]))
    changed('unknown-unit', lambda p: p['trial']['inputs']['positions'][0]['observations']['up'][0].update(sourceUnit='cm'))
    changed('negative-revision', lambda p: p['trial'].update(inputRevision=-1))
    changed('unsafe-revision', lambda p: p['trial'].update(inputRevision=2**53+1))
    changed('missing-run-id', lambda p: p['runs'][0].pop('runId'))
    changed('foreign-report', lambda p: p['reports'][0].update(runId='independent-synthetic-run'))
    changed('foreign-report-key', lambda p: p['reports'][0]['reportSnapshot']['runKey'].update(trialId='other-trial'))
    changed('repeated-report', lambda p: p['reports'].append(copy.deepcopy(p['reports'][0])))
    changed('unknown-profile', lambda p: p['trial']['inputs']['profile'].update(profileVersion='99'))
    changed('unknown-approval-field', lambda p: p['trial'].update(confirmed=True))
    changed('reserved-member', lambda p: p['trial']['reportMeta'].update({'constructor':'учебное значение'}))
    changed('wrong-input-digest', lambda p: p['runs'][0].update(inputDigest='0'*64))
    changed('wrong-extremum', lambda p: next(iter(p['runs'][0]['extrema'].values()))[0].update(positionId='absent'))
    changed('altered-result-rehashed', lambda p: p['runs'][0]['axis'].update(B='333'))
    value = copy.deepcopy(envelope)
    value['payload']['trial']['inputs']['positions'][2]['observations']['up'][4]['raw'] = '21'
    cases['changed-raw-old-hash'] = (canonical(value), 'FILE_INTEGRITY')
    value = copy.deepcopy(envelope)
    value['formatVersion'] = '19.0'
    cases['future-version'] = (seal(value), 'FILE_VERSION')
    cases['invalid-json'] = (b'{"format":', 'FILE_STRUCTURE')
    cases['invalid-encoding'] = (b'\xff\xfe{}', 'FILE_STRUCTURE')
    cases['duplicate-escaped-key'] = (br'{"format":"vsz-trial","fo\u0072mat":"vsz-trial"}','FILE_STRUCTURE')
    cases['depth-65'] = (b'['*64 + b'0' + b']'*64, 'FILE_RESOURCE_LIMIT')
    cases['long-string'] = (b'"' + b'x'*(1048576+1) + b'"','FILE_RESOURCE_LIMIT')
    return cases


def invalid_files(browser, work, urls, files, evidence):
    c = browser.start(work/'reject')
    p = new_page(c, urls['normal'])
    button(p,'Загрузить пример T06').click()
    label(p,'Текущее испытание для отказов')
    calculate(p)
    run_id, report_id, _ = fix_pdf(p, work/'before-refusals.pdf')
    save(p)
    old = db(p,'Текущее испытание для отказов')
    initial_stores = stores(p)
    requests = []
    p.on("request", lambda req: requests.append(req.url) if req.url.startswith(("http:", "https:")) else None)
    cases = make_negative_cases(files/('t06-history'+SUFFIX))
    negative = files/'negative'
    negative.mkdir(exist_ok=True)
    results = {}
    def reject(path, code):
        pick(p,path)
        dialogue = p.get_by_role('dialog')
        expect(dialogue.get_by_role('alert')).to_be_visible(timeout=20000)
        dialogue.get_by_text('Служебные сведения', exact=True).click()
        expect(dialogue.locator('details[open] code')).to_contain_text(code)
        assert not button(dialogue,OPEN).count() and not button(dialogue,DISCARD).count()
        if path.name.startswith('altered-result-rehashed'):
            expect(dialogue).to_contain_text('расходится с расчётом ядра')
            snap(p,evidence,'rejected-history',dialogue)
        button(dialogue,'Отмена').click()
        live = p.locator('article[data-report-id]')
        expect(live).to_have_attribute('data-report-id',report_id)
        assert live.get_attribute('data-run') == run_id
        assert db(p,'Текущее испытание для отказов') == old
        assert stores(p) == initial_stores and not requests
        results[path.name.split('.')[0]] = code
    for key,(data,code) in cases.items():
        path = (negative if key in {'altered-result-rehashed','changed-raw-old-hash','future-version','duplicate-escaped-key'} else work)/(key+SUFFIX)
        path.write_bytes(data)
        reject(path,code)
    # A real file with a logical size one byte above the cap. The selection is rejected before reading its contents.
    over = work/('size-128MiB-plus-one'+SUFFIX)
    with over.open('wb') as f:
        f.truncate(128*1024*1024+1)
    reject(over,'FILE_RESOURCE_LIMIT')
    nav(p,'Испытание')
    raw_field(p,3,'up',5).fill('−0,00100')
    pick(p,negative/('changed-raw-old-hash'+SUFFIX))
    expect(p.get_by_role('dialog').get_by_role('alert')).to_contain_text('Контрольная сумма не совпадает')
    expect(button(p,DISCARD)).to_have_count(0)
    button(p.get_by_role('dialog'),'Отмена').click()
    expect(raw_field(p,3,'up',5)).to_have_value('−0,00100')
    assert old == db(p,'Текущее испытание для отказов')
    c.close()
    return results


def conflicts(browser, work, urls, files, evidence):
    c = browser.start(work/'conflicts')
    p = new_page(c, urls['normal'])
    full, bare = (files/('t06-'+suffix+SUFFIX) for suffix in ('history','sources'))
    enter(p,full)
    save(p)
    title = 'Учебный перенос T06'
    original = db(p,title)
    trial = original['value']['trial']
    # Same IDs and revisions, equal sources, different history.
    d = preview(p,bare)
    expect(d).to_contain_text('Версии испытания расходятся')
    expect(d).to_contain_text('расчётов 1, отчётов 1')
    snap(p,evidence,'history-conflict',d.locator('.file-conflict'))
    button(d,'Отмена').click()
    assert db(p,title) == original
    collision = checked(bare)
    collision['payload']['trial']['inputs']['positions'][2]['observations']['up'][4]['raw']='0,00'
    different = files/('conflict-same-revision'+SUFFIX)
    different.write_bytes(seal(collision))
    d = preview(p,different)
    expect(d).to_contain_text('Версии испытания расходятся')
    button(d,COPY).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    fork = issue_download(p,work/('fork'+SUFFIX))['payload']
    assert fork['trial']['trialId'] != trial['trialId'] and fork['trial']['recordRevision'] != trial['recordRevision']
    assert fork['trial']['inputRevision'] == 1 and fork['runs'] == fork['reports'] == []
    assert fork['trial']['inputs'] == collision['payload']['trial']['inputs'] and fork['trial']['origin'] == trial['origin']
    assert db(p,title) == original
    label(p,'Учебная отдельная копия'); save(p)
    assert db(p,'Учебная отдельная копия')['value']['trial']['trialId'] == fork['trial']['trialId']
    # A different tab changes the previously identical record after preview but before confirmation.
    a = new_page(c,urls['normal'])
    open_record(a,title)
    d=preview(p,full)
    expect(button(d,SAME)).to_be_visible()
    raw_field(a,1,'up',1).fill('11,00')
    save(a)
    superseding = db(a,title)
    button(d,SAME).click()
    expect(d).to_contain_text('Предпросмотр обновлён')
    expect(d).to_contain_text('Версии испытания расходятся')
    expect(button(d,COPY)).to_be_visible()
    button(d,'Отмена').click()
    assert db(a,title) == superseding
    # A tombstoned ID is not resurrected by confirming its old downloaded file.
    nav(a,'Мои испытания')
    row = a.locator('article.local-trial').filter(has=a.get_by_role('heading',name=title,exact=True))
    button(row,'Удалить').click()
    button(a.get_by_role('dialog'),'Удалить испытание').click()
    expect(row).to_have_count(0)
    d=preview(p,full)
    expect(d).to_contain_text('ранее удалено')
    button(d,COPY).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert db(p,title) is None
    c.close()
    return {'sourcesAgainstFull':'conflict','sameRevisionDifferentRaw':'independent copy','stalePreview':'new decision required',
            'deletedOriginal':'only new copy','originalHistoryKept':True,'copyHistoryEmpty':True}


def dirty_navigation(browser, work, urls, files):
    c = browser.start(work/'navigation')
    p = new_page(c,urls['normal'])
    button(p,'Загрузить пример T06').click()
    label(p,'Учебный переход')
    calculate(p); run,report,_ = fix_pdf(p, work/'dirty.pdf')
    save(p)
    last = db(p,'Учебный переход')
    nav(p,'Испытание')
    raw_field(p,2,'up',1).fill('22,00')
    incoming = files/('t06-history'+SUFFIX)
    button(preview(p,incoming),OPEN).click()
    d=p.get_by_role('dialog',name='Сохранить текущие правки перед открытием?')
    button(d,'Остаться в испытании').click()
    expect(raw_field(p,2,'up',1)).to_have_value('22,00')
    button(preview(p,incoming),OPEN).click()
    saved_file = issue_download(p,work/('current-before-import'+SUFFIX),opener='Скачать файл текущего испытания')['payload']
    assert saved_file['trial']['inputs']['positions'][1]['observations']['up'][0]['raw'] == '22,00'
    assert saved_file['runs'][0]['runId'] == run and saved_file['reports'][0]['reportId'] == report
    expect(d).to_be_visible()
    # Native abort rolls the entire write back, even after the snapshot request succeeded.
    p.evaluate("""() => {const orig=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){const r=orig.apply(this,args);
        if(this.name==='snapshots'){IDBObjectStore.prototype.put=orig;
        r.addEventListener('success',()=>this.transaction.abort())} return r}}""")
    button(d,'Сохранить локально и продолжить').click()
    expect(d.get_by_role('alert')).to_contain_text('Текущие данные остаются')
    assert db(p,'Учебный переход') == last
    button(d,'Остаться в испытании').click()
    expect(raw_field(p,2,'up',1)).to_have_value('22,00')
    button(preview(p,incoming),OPEN).click()
    button(d,'Сохранить локально и продолжить').click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert db(p,'Учебный переход')['value'] == saved_file
    expect(raw_field(p,2,'up',1)).to_have_value('0')
    raw_field(p,1,'up',1).fill('abc')
    button(preview(p,files/('partial'+SUFFIX)),OPEN).click()
    button(d,DISCARD).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert active_fields(p) == field_values(checked(files/('partial'+SUFFIX))['payload']['trial'])
    c.close()
    return {'invalidFileBeforeDecision':True,'stayed':True,'fullWorkingFileDownloaded':True,'nativeAbortPreservedOriginal':True,
            'retrySavedSourcesAndHistory':True,'explicitDiscard':True}


def late_operations(browser, work, urls, files):
    c = browser.start(work/'races')
    p = new_page(c,urls['normal'])
    button(p,'Загрузить пример T06').click()
    def start_slow_calculation():
        p.evaluate("""() => { const cryptoAPI = Object.getPrototypeOf(crypto.subtle), normal = cryptoAPI.digest;
          cryptoAPI.digest = function(...args) {cryptoAPI.digest=normal;
            return new Promise((ok,fail)=>{window.releaseCore=()=>normal.apply(this,args).then(ok,fail)})} }""")
        p.get_by_role('button',name=re.compile('^(Рассчитать|Пересчитать)$')).click()
        p.wait_for_function("typeof window.releaseCore === 'function'")
    def release_calc():
        p.evaluate("() => {const release=window.releaseCore;delete window.releaseCore;release()}")
    def hold_worker():
        p.evaluate("""() => {const post=Worker.prototype.postMessage;window.heldWrites=0;delete window.releaseWrite;
          Worker.prototype.postMessage=function(m,...args) {
            if(m.action==='write'){window.heldWrites++;window.releaseWrite=()=>{Worker.prototype.postMessage=post;post.call(this,m,...args)}}
            else post.call(this,m,...args)}}""")
    start_slow_calculation()
    # Hold a real worker command, then release the real calculation. A completed run changes export membership.
    hold_worker()
    button(p,'Скачать файл испытания').click()
    exp=p.get_by_role('dialog',name='Скачать файл испытания')
    downloads=[]
    p.on('download',lambda d: downloads.append(d.suggested_filename))
    button(exp,'Скачать файл испытания').click()
    p.wait_for_function('!!window.releaseWrite')
    expect(button(exp,'Скачать файл испытания')).to_be_disabled()
    release_calc()
    p.locator('data[data-metric]').first.wait_for(state='attached')
    p.evaluate('() => window.releaseWrite()')
    expect(exp.get_by_role('alert')).to_contain_text('изменилась')
    assert downloads == [] and p.evaluate('window.heldWrites') == 1
    button(exp,'Обновить предпросмотр').click()
    with p.expect_download() as event:
        button(exp,'Скачать файл испытания').click()
    event.value.save_as(work/'fresh-after-race.json')
    assert len(checked(work/'fresh-after-race.json')['payload']['runs']) == 1
    assert len(downloads) == 1
    nav(p,'Испытание')
    hold_worker()
    button(p,'Скачать файл испытания').click()
    button(exp,'Скачать файл испытания').click()
    p.wait_for_function('!!window.releaseWrite')
    # Inject a normal input event while the modal has focus to exercise the final revision guard.
    raw_field(p,4,'down',1).evaluate("""f => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,'-0,00100');
      f.dispatchEvent(new Event('input',{bubbles:true})); }""")
    p.evaluate('() => window.releaseWrite()')
    expect(exp.get_by_role('alert')).to_contain_text('изменилась')
    assert len(downloads) == 1
    button(exp,'Отмена').click()
    expect(raw_field(p,4,'down',1)).to_have_value('-0,00100')
    edited = issue_download(p,work/'fresh-after-input.json')['payload']['trial']
    assert field_values(edited)['p04-raw-down-1'] == '-0,00100'
    start_slow_calculation()
    empty = files/('empty'+SUFFIX)
    button(preview(p,empty),OPEN).click()
    button(p.get_by_role('dialog'),DISCARD).click()
    expect(p.locator('dialog[open]')).to_have_count(0)
    release_calc()
    # A subsequent real export yields the newly opened trial and its own empty history.
    exp2=issue_download(p,work/'after-late-calculation.json')
    assert exp2 == checked(empty)
    nav(p,'Отчёт')
    expect(p.get_by_role('heading',name='Нет актуального результата')).to_be_visible()
    c.close()
    return {'staleExportDownloads':0,'freshRetryDownloads':1,'rawEditDuringPreparationKept':True,'latePreviousRunIgnored':True,
            'importedGraphMatchedAfterLateResponse':True}


def conflicting_session(browser, work, urls, files):
    c = browser.start(work/'two-tabs')
    a = new_page(c,urls['normal'])
    button(a,'Загрузить пример T06').click()
    title='Конфликт при передаче файла'
    label(a,title); save(a)
    original=db(a,title)['value']['trial']['trialId']
    b = new_page(c,urls['normal'])
    open_record(b,title)
    raw_field(a,1,'up',1).fill('11,00');save(a)
    winner=db(a,title)
    raw_field(b,2,'down',4).fill('−0,00700')
    calculate(b)
    run,report,_=fix_pdf(b,work/'conflicting.pdf')
    button(b,'Сохранить испытание').click()
    expect(b.locator('.local-save-status')).to_contain_text('Конфликт редакций')
    button(b,'Создать копию моих правок').click()
    expect(b.get_by_text(re.compile('Копия исходных данных сохранена'))).to_be_visible()
    backup=work/('conflicting-with-history'+SUFFIX)
    graph=issue_download(b,backup)['payload']
    assert graph['trial']['trialId']==original and len(graph['runs'])==len(graph['reports'])==1
    assert graph['runs'][0]['runId']==run and graph['reports'][0]['reportId']==report
    issued=graph['reports'][0]['issuances'][0]
    assert issued['action']=='pdf-handed-to-browser'
    assert field_values(graph['trial'])['p02-raw-down-4']=='−0,00700' and field_values(graph['trial'])['p01-raw-up-1']=='0'
    assert winner_is_intact(a, winner)
    expect(b.locator('.local-save-status')).to_contain_text('Конфликт редакций')
    c.close()
    c=browser.start(work/'conflict-transfer')
    p=new_page(c,urls['pages'])
    enter(p,backup)
    save(p)
    assert db(p,title)['value']==graph
    c.close()
    return {'runId':run,'reportId':report,'eventId':issued['eventId'],'originalTrialId':original,
            'restoredFullConflictingSession':True,'winningTabIsolated':True}


def winner_is_intact(page, original):
    # Both editable records may have the same human-readable title. Check the winning trial by ID.
    from corrections import snapshots
    return [s for s in snapshots(page) if s['trial']['trialId']==original['value']['trial']['trialId']]==[original['value']]


def plan_transfer(browser, work, urls, files):
    c=browser.start(work/'plan-export')
    p=new_page(c,urls['normal'])
    button(p,'Новый расчёт').click()
    label(p,'Учебный план в файле')
    button(p,'Учебный план 40–960 мм').click()
    button(p,'Применить план').click()
    expect(p.get_by_role('status').filter(has_text='План применён')).to_be_visible()
    current = issue_download(p,work/'plan-with-receipt.json')['payload']
    accepted = current['trial']['planning']['accepted']
    assert current['trial']['planning']['receipt']['proposalVersion'] == accepted['version']
    metadata(p,'environment')
    button(p,'Добавить точку температуры').click()
    for i,v in enumerate(['учебная точка','20,50','21.00']):
        p.locator('.meta-temperatures input').nth(i).fill(v)
    p.locator('input[id$="-raw-up-1"]').first.fill('−0,00400')
    expand(p.locator('details.plan-fold').first)
    p.locator('#plan-constraint').fill('Отдельная рабочая правка')
    path=files/('accepted-plan'+SUFFIX)
    g=issue_download(p,path)['payload']
    assert g['trial']['planning']['accepted'] == accepted
    assert 'receipt' not in g['trial']['planning']
    assert g['trial']['planning']['form']['constraint']=='Отдельная рабочая правка'
    c.close()
    c=browser.start(work/'plan-import')
    p=new_page(c,urls['standalone'])
    enter(p,work/'plan-with-receipt.json')
    assert issue_download(p,work/'receipt-again.json')['payload'] == current
    save(p)
    # The modified working version belongs to the same trial. Open it in a fresh independent profile.
    c.close()
    c=browser.start(work/'plan-working-import')
    p=new_page(c,urls['standalone'])
    enter(p,path)
    metadata(p,'environment')
    expect(p.locator('.meta-temperatures input').nth(1)).to_have_value('20,50')
    expand(p.locator('details.plan-fold').first)
    expect(p.locator('#plan-constraint')).to_have_value('Отдельная рабочая правка')
    assert issue_download(p,work/'plan-again.json')['payload']==g
    c.close()
    return {'acceptedVersion':accepted['version'],'originalReceiptRoundTrip':True,'expiredReceiptStayedAbsent':True,
            'acceptedAndWorkingFormEqualAfterTransfer':True,'temperatureStart':'20,50'}


def historical_ids(browser, work, urls, files):
    from corrections import positions
    def transfer_ids(context, source):
        archive = work / ('historical-targets'+SUFFIX)
        graph = issue_download(source, archive)['payload']
        context.close()
        profile = work/'ids-file-receiver'
        context = browser.start(profile)
        page = new_page(context, urls['pages'])
        enter(page, archive)
        assert issue_download(page, work/'check-incoming-ids.json')['payload'] == graph
        return context, page, profile, urls['pages']
    return positions(browser,work/'ids-file-origin',urls['normal'],False,None,transfer_ids)


def narrow_preview(browser, work, urls, files, evidence):
    context = browser.start(work/'narrow-import', (390, 800))
    page = new_page(context, urls['normal'])
    dialog = preview(page, files/('t06-history'+SUFFIX))
    layouts = []
    for width, percent in [(390, 100), (360, 100), (320, 100), (320, 200)]:
        page.set_viewport_size({'width': width, 'height': 800})
        page.evaluate('(scale) => {document.documentElement.style.fontSize=scale}', str(percent)+'%')
        layout = dialog.evaluate('d => [d.clientWidth,d.scrollWidth,document.documentElement.scrollWidth]')
        assert layout[0] == layout[1] and layout[2] == width, (width, percent, layout)
        layouts.append({'width':width,'textPercent':percent,'dialogWidth':layout[0]})
        if width == 390:
            snap(page,evidence,'mobile-preview',dialog)
    button(dialog,OPEN).focus()
    expect(button(dialog, OPEN)).to_be_focused()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(button(page,'Открыть файл испытания')).to_be_focused()
    context.close()
    return layouts


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--site', type=Path, required=True)
    parser.add_argument('--pages', type=Path, required=True)
    parser.add_argument('--standalone', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser', help='Chrome/Chromium executable')
    args=parser.parse_args()
    files=args.output/'examples';files.mkdir(parents=True,exist_ok=True)
    evidence=args.output/'evidence';evidence.mkdir(exist_ok=True)
    result={}
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
        root=Path(directory)
        mount=root/'pages';mount.mkdir()
        (mount/'vsz-positioning-calculator').symlink_to(args.pages.resolve(),target_is_directory=True)
        with static_site(args.site.resolve()) as normal, static_site(mount) as prefix:
            urls={'normal':normal,'pages':prefix+'vsz-positioning-calculator/','standalone':args.standalone.resolve().as_uri()}
            b=Browser(pw,args)
            for name,func,extra in [('drafts',drafts,[]),('source',make_history,[evidence]),('transfer',transfer,[evidence]),
                                    ('invalid',invalid_files,[evidence]),('conflicts',conflicts,[evidence]),
                                    ('unsaved',dirty_navigation,[]),('late',late_operations,[]),
                                    ('conflictingSession',conflicting_session,[]),('plan',plan_transfer,[]),
                                    ('historicalTargets',historical_ids,[]),('narrowPreview',narrow_preview,[evidence])]:
                if name=='transfer':
                    extra.append(result['source'])
                result[name]=func(b,root,urls,files,*extra)
                print('PASS',name,flush=True)
            http=[r for r in b.requests if r[1].startswith(('http:', 'https:'))]
            assert all(method=='GET' and urlsplit(url).hostname=='127.0.0.1' and kind in ('document','script','stylesheet')
                       for method,url,kind in http), http
            assert not b.errors, b.errors
            result['network']={'httpAssetRequests':len(http),'externalRequests':0,'measurementRequests':0,'pageErrors':b.errors}
            c=b.start(root/'version');result['browser']=c.browser.version;c.close()
    (evidence/'exchange.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print('PASS network and cross-profile verification')


if __name__=='__main__':
    main()
