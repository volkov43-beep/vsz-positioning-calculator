"""Fail closed on an incomplete or unsuccessful run of the unmodified reproduce.py."""
from collections import Counter
from pathlib import Path
import hashlib
import json
import sys

CASES = (('focus',1292),('focus',320),('two_tabs',1292),('two_tabs_auto',1292),('two_tabs_old',1292))
NAME = ['Смена А • станок 17']

def validate(report, digest):
    issues=[]
    expected=Counter((n,k,w) for n in (1,2) for k,w in CASES)
    if not report.get('browser') or report.get('sha256')!=digest:
        issues.append("input: missing browser or wrong HTML")
    runs=report.get('runs',[])
    if Counter((x.get('n'),x.get('case'),x.get('width')) for x in runs)!=expected:
        issues.append("coverage: missing, duplicate or unknown case")
    for x in runs:
        name=x.get('case')
        tag=f"{x.get('n')} {name} {x.get('width')}"
        r=x.get('observed',{})
        if 'error' in r:
            issues.append(tag+' ERROR '+str(r['error']))
            continue
        try:
            if name=='focus':
                ok=(r['after']==r['original'] and r['original']['year']=='2020' and bool(r['original']['version']))
                for k in ('first','second'):
                    v=r[k]
                    ok=ok and (v['tab']=='T04' and v['requested']==v['focus']=='year'
                        and v['yearVisible'] is True and v['raw']=='20хх' and v['group']=='Станок'
                        and v['version']==r['original']['version'] and 'Не сохранено' in v['notice']
                        and 'не сохран' in v['footer'].lower() and 'Сохранено' not in v['footer'])
                if not ok: issues.append('R2 '+tag)
            else:
                b=r['B']
                ok=(r['first']==r['after']==NAME and b['label']==NAME[0] and b['pending'] is None
                    and r['before']['year']=='2020' and r['afterRead']['year']=='2024'
                    and r['before']['version'] and b['version']==r['afterRead']['version']!=r['before']['version']
                    and b['notice'].startswith('Сохранено'))
                if not ok: issues.append('R1 '+tag)
        except (KeyError,TypeError,AttributeError) as e:
            issues.append(tag+" incomplete "+str(e))
    return issues

if __name__=='__main__':
    result=json.loads(Path(sys.argv[1]).read_text(encoding='utf8'))
    sha=hashlib.sha256(Path(sys.argv[2]).read_bytes()).hexdigest()
    problems=validate(result,sha)
    if problems:
        print(*problems,sep='\n')
        sys.exit(1)
    import copy
    for case in ['missing','timeout','duplicate','focus','name','version']:
        bad=copy.deepcopy(result)
        runs=bad['runs']
        focus=next(r['observed'] for r in runs if r['case']=='focus')
        label=next(r['observed'] for r in runs if r['case']=='two_tabs_auto')
        if case=='missing': runs.pop()
        if case=='timeout': label['error']='Timeout'
        if case=='duplicate': runs.append(runs[0])
        if case=='focus': focus['second']['focus']=None
        if case=='name': label['after']=['Проба X']
        if case=='version': focus['after']['version']='other'
        if not validate(bad,sha): sys.exit("unnoticed mutation "+case)
    print('PASS R1 6/6, R2 4/4, negative controls 6/6')
