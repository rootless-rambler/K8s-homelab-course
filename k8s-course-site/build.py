#!/usr/bin/env python3
"""Build the course site into one self-contained index.html.

Reads content/*.md (weeks, phases, git page, baseline page, sources, link
map) and src/ (template.html, style.css, app.js, git-art.svg), and writes
index.html next to this script. Standard library only; the output is
deterministic for the same inputs.

The build is strict. It exits non-zero, printing every problem, on: unknown
or malformed link keys, an unclosed code fence or ::: block, a day without a
Goal or a Learn section, an internal #link that points at no page, a
claude.ai/artifact URL, and missing weeks or front matter.

    python3 build.py            build; refuses to overwrite index.html if
                                there are problems
    python3 build.py --check    build to memory only and report problems
    python3 build.py --out dist write index.html plus static/ into dist/,
                                for Cloudflare Pages or any static host
                                (still written when there are problems, so
                                you can look at it, but the exit code is 1)
"""
import base64
import hashlib
import html
import json
import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent
CONTENT = ROOT / 'content'
SRC = ROOT / 'src'
OUT = ROOT / 'index.html'
STATIC = ROOT / 'static'
TOTAL_WEEKS = 34
TOTAL_PHASES = 8
PROBLEMS = []


def problem(msg):
    PROBLEMS.append(msg)


# ---------------------------------------------------------------- helpers

def esc(s, quote=False):
    return html.escape(s, quote=quote)


def attr(s):
    return html.escape(s, quote=True)


def strip_tags(s):
    return html.unescape(re.sub(r'<[^>]+>', '', s))


def read_doc(path):
    """Split a file into (front matter dict, body text)."""
    text = path.read_text(encoding='utf-8').replace('\r\n', '\n')
    meta = {}
    if text.startswith('---\n'):
        end = text.index('\n---\n', 4)
        for line in text[4:end].split('\n'):
            if line.strip():
                k, _, v = line.partition(':')
                meta[k.strip()] = v.strip()
        text = text[end + 5:]
    return meta, text


# ---------------------------------------------------------------- lint

def lint_markdown(path):
    """Check fence and ::: balance in one content file, with line numbers."""
    _, text = read_doc(path)
    in_code, fence_line, blocks_open = False, 0, []
    for n, line in enumerate(text.split('\n'), 1):
        s = line.strip()
        if s.startswith('```'):
            in_code = not in_code
            fence_line = n
            continue
        if in_code:
            continue
        if s.startswith(':::'):
            if s == ':::':
                if not blocks_open:
                    problem(f'{path.name}: stray ":::" closer near body line {n}')
                else:
                    blocks_open.pop()
            else:
                blocks_open.append((n, s))
    if in_code:
        problem(f'{path.name}: unclosed code fence opened near body line {fence_line}')
    for n, s in blocks_open:
        problem(f'{path.name}: unclosed block "{s[:40]}" opened near body line {n}')


def lint_content():
    for path in sorted(CONTENT.glob('*.md')):
        lint_markdown(path)


# ------------------------------------------------------------- link map

LINKS = {}


def load_links():
    _, body = read_doc(CONTENT / 'links.md')
    for line in body.split('\n'):
        if not line.startswith('- '):
            continue
        m = re.match(r'^- ([\w-]+): \[(.+)\]\((\S+)\)\s*$', line)
        if not m:
            problem(f'links.md: malformed link entry "{line[:60]}" (expected "- key: [Title](url)")')
            continue
        if m.group(1) in LINKS:
            problem(f'links.md: duplicate link key "{m.group(1)}"')
        LINKS[m.group(1)] = (m.group(2), m.group(3))


def refs_html(keys, where):
    out = []
    for k in keys.split():
        if k not in LINKS:
            problem(f'{where}: unknown link key "{k}"')
            continue
        t, u = LINKS[k]
        if u.startswith('#'):
            out.append(f'<a href="{attr(u)}">{esc(t)} →</a>')
        else:
            out.append(f'<a href="{attr(u)}" target="_blank" rel="noopener">{esc(t)} ↗</a>')
    return f'<div class="refs">{"".join(out)}</div>' if out else ''


# ------------------------------------------------------- inline markdown

CODE_SPAN = re.compile(r'(`+)(.+?)\1')
LINK = re.compile(r'\[([^\]]+)\]\(([^)\s]+)\)')
BOLD = re.compile(r'\*\*(.+?)\*\*')
EM = re.compile(r'(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])')


def inline(s):
    codes = []

    def stash(m):
        codes.append('<code>' + esc(m.group(2).strip() if m.group(1) != '`' else m.group(2)) + '</code>')
        return f'\x00{len(codes) - 1}\x00'

    s = CODE_SPAN.sub(stash, s)
    s = esc(s)

    def link(m):
        text, url = m.group(1), html.unescape(m.group(2))
        if url.startswith('#'):
            return f'<a href="{attr(url)}">{text}</a>'
        return f'<a href="{attr(url)}" target="_blank" rel="noopener">{text}</a>'

    s = LINK.sub(link, s)
    s = BOLD.sub(r'<b>\1</b>', s)
    s = EM.sub(r'<em>\1</em>', s)
    return re.sub('\x00(\\d+)\x00', lambda m: codes[int(m.group(1))], s)


# -------------------------------------------------------- block markdown

FENCE = re.compile(r'^```(.*)$')
HEADING = re.compile(r'^(#{1,6})\s+(.*)$')
LIST_ITEM = re.compile(r'^(\s*)([-*]|\d+\.)\s+')
DOCS = re.compile(r'^Docs:\s*(.+)$')
CODE_TITLES = {'bash': 'Terminal', 'sh': 'Terminal', 'shell': 'Terminal', 'console': 'Terminal',
               'yaml': 'YAML', 'text': 'Text', 'ini': 'Config', 'toml': 'Config', 'conf': 'Config',
               'json': 'JSON', 'python': 'Python', 'cfg': 'Config', 'diff': 'Diff', 'markdown': 'Markdown',
               'md': 'Markdown', 'hcl': 'HCL', 'haproxy': 'haproxy.cfg', 'dockerfile': 'Containerfile', 'vim': 'vimrc'}


def code_block(title, code):
    return (f'<div class="code"><div class="ch"><span>{esc(title)}</span>'
            f'<button class="copy" type="button">Copy</button></div>'
            f'<pre><code>{esc(code)}</code></pre></div>')


def indent_of(line):
    return len(line) - len(line.lstrip(' '))


def starts_block(line):
    s = line
    return bool(FENCE.match(s.strip()) and s.strip().startswith('```') or HEADING.match(s) or LIST_ITEM.match(s)
                or s.startswith(':::') or DOCS.match(s) or s.startswith('|'))


def heading_html(level, text):
    level = max(2, min(level, 4))
    m = re.match(r'^(.*?)\s*\(([^()]+)\)$', text)
    if level == 3 and m and re.search(r'\d', m.group(2)):
        return f'<h3>{inline(m.group(1))} <span class="small">({esc(m.group(2))})</span></h3>'
    return f'<h{level}>{inline(text)}</h{level}>'


def table_html(rows):
    def cells(r):
        r = r.strip()
        if r.startswith('|'):
            r = r[1:]
        if r.endswith('|'):
            r = r[:-1]
        return [c.strip() for c in r.split('|')]
    head = cells(rows[0])
    body = [cells(r) for r in rows[2:]]
    h = ''.join(f'<th>{inline(c)}</th>' for c in head)
    b = ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in body)
    return f'<div class="tbl"><table class="stack"><thead><tr>{h}</tr></thead><tbody>{b}</tbody></table></div>'


def render(text, ol_class=None, where=''):
    return ''.join(blocks(text.split('\n'), ol_class, where))


def blocks(lines, ol_class=None, where=''):
    out = []
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        m = FENCE.match(line.strip()) if line.strip().startswith('```') else None
        if m:
            info = m.group(1).strip().split(None, 1)
            lang = info[0] if info else ''
            title = info[1] if len(info) > 1 else CODE_TITLES.get(lang, lang.capitalize() or 'Code')
            base = indent_of(line)
            i += 1
            code = []
            while i < n and lines[i].strip() != '```':
                code.append(lines[i][base:] if lines[i][:base].strip() == '' else lines[i].lstrip())
                i += 1
            if i >= n:
                problem(f'{where}: unclosed code fence')
            i += 1
            out.append(code_block(title, '\n'.join(code)))
            continue
        if line.startswith(':::'):
            kind, _, rest = line[3:].strip().partition(' ')
            i += 1
            inner, in_code = [], False
            while i < n:
                s = lines[i].strip()
                if s.startswith('```'):
                    in_code = not in_code
                if not in_code and s == ':::':
                    break
                inner.append(lines[i])
                i += 1
            if i >= n:
                problem(f'{where}: unclosed ::: block')
            i += 1
            body = ''.join(blocks(inner, ol_class, where))
            if kind == 'details':
                summary = rest or 'Stuck? Reference solution (write yours first)'
                out.append(f'<details class="ans"><summary>{inline(summary)}</summary>{body}</details>')
            elif kind == 'note':
                out.append(f'<div class="note">{body}</div>')
            else:
                problem(f'{where}: unknown block :::{kind}')
                out.append(body)
            continue
        m = HEADING.match(line)
        if m:
            out.append(heading_html(len(m.group(1)), m.group(2).strip()))
            i += 1
            continue
        m = DOCS.match(line)
        if m:
            out.append(refs_html(m.group(1), where))
            i += 1
            continue
        if line.startswith('|') and i + 1 < n and re.match(r'^\|?\s*:?-{3,}', lines[i + 1]):
            rows = []
            while i < n and lines[i].startswith('|'):
                rows.append(lines[i])
                i += 1
            out.append(table_html(rows))
            continue
        m = LIST_ITEM.match(line)
        if m:
            html_, i = list_html(lines, i, ol_class, where)
            out.append(html_)
            continue
        para = [line.strip()]
        i += 1
        while i < n and lines[i].strip() and not starts_block(lines[i]):
            para.append(lines[i].strip())
            i += 1
        text = ' '.join(para)
        if text.startswith('Goal:'):
            out.append(f'<p class="goal"><b>Goal:</b> {inline(text[5:].strip())}</p>')
        else:
            out.append(f'<p>{inline(text)}</p>')
    return out


def list_html(lines, i, ol_class, where):
    n = len(lines)
    first = LIST_ITEM.match(lines[i])
    base = len(first.group(1))
    ordered = first.group(2)[0].isdigit()
    items = []
    while i < n:
        m = LIST_ITEM.match(lines[i])
        if not m or len(m.group(1)) != base or m.group(2)[0].isdigit() != ordered:
            break
        ci = len(m.group(0))
        body = [lines[i][ci:]]
        loose = False
        i += 1
        while i < n:
            ln = lines[i]
            if not ln.strip():
                j = i
                while j < n and not lines[j].strip():
                    j += 1
                if j < n and indent_of(lines[j]) >= ci:
                    body.extend([''] * (j - i))
                    loose = True
                    i = j
                    continue
                break
            if indent_of(ln) >= ci:
                body.append(ln[ci:])
                i += 1
                continue
            if starts_block(ln):
                break
            if body[-1].strip():
                body.append(ln.strip())
                i += 1
                continue
            break
        parts = blocks(body, None, where)
        if len(parts) == 1 and parts[0].startswith('<p>') and not loose:
            items.append(parts[0][3:-4])
        else:
            items.append(''.join(parts))
        # skip blank lines between items of the same list
        j = i
        while j < n and not lines[j].strip():
            j += 1
        if j < n and j != i:
            m2 = LIST_ITEM.match(lines[j])
            if m2 and len(m2.group(1)) == base and m2.group(2)[0].isdigit() == ordered:
                i = j
    tag = 'ol' if ordered else 'ul'
    cls = f' class="{ol_class}"' if ordered and ol_class else ''
    return f'<{tag}{cls}>' + ''.join(f'<li>{x}</li>' for x in items) + f'</{tag}>', i


def split_sections(body, marker):
    """Split body on lines starting with marker (e.g. '## '), ignoring code fences."""
    pre, sections, cur, in_code = [], [], None, False
    for line in body.split('\n'):
        if line.strip().startswith('```'):
            in_code = not in_code
        if not in_code and line.startswith(marker):
            cur = [line[len(marker):].strip(), []]
            sections.append(cur)
            continue
        (cur[1] if cur else pre).append(line)
    return '\n'.join(pre), [(t, '\n'.join(b)) for t, b in sections]


# ------------------------------------------------------------ components

def chk(key, label):
    return (f'<label class="chk"><input type="checkbox" data-k="{attr(key)}" '
            f'aria-label="Done: {attr(strip_tags(label))}"></label>')


def quiz_html(text, where):
    qs = []
    for line in text.split('\n'):
        if re.match(r'^\d+\.\s', line):
            qs.append({'q': re.sub(r'^\d+\.\s+', '', line).strip(), 'a': [], 'c': None, 'why': ''})
        elif re.match(r'^\s+- \[[ x]\]\s', line):
            q = qs[-1]
            if '[x]' in line:
                q['c'] = len(q['a'])
            q['a'].append(re.sub(r'^\s+- \[[ x]\]\s+', '', line).strip())
        elif line.strip().startswith('Why:'):
            qs[-1]['why'] = line.strip()[4:].strip()
    out = []
    for qi, q in enumerate(qs):
        if q['c'] is None or not q['why'] or len(q['a']) < 2:
            problem(f'{where}: incomplete quiz question "{q["q"][:40]}"')
            continue
        na = len(q['a'])
        order = sorted(range(na), key=lambda a: (a * 7 + qi * 3) % na)
        btns = ''.join(f'<button type="button" data-i="{a}">{esc(q["a"][a])}</button>' for a in order)
        out.append(f'<div class="q" data-c="{q["c"]}"><p>{esc(q["q"])}</p><div class="opts">{btns}</div>'
                   f'<p class="why" hidden>{esc(q["why"])}</p></div>')
    return f'<div class="quiz">{"".join(out)}</div>'


def checklist(text, prefix):
    rows = []
    for line in text.split('\n'):
        m = re.match(r'^- ([\w-]+): (.*?)(?:\s+Docs: (.+))?$', line)
        if not m:
            continue
        key = prefix + m.group(1)
        label = m.group(2)
        docs = refs_html(m.group(3), key) if m.group(3) else ''
        rows.append((key, label, docs))
    return rows


def cards(text, where):
    _, secs = split_sections(text, '### ')
    return ''.join(f'<div class="card"><h3>{inline(t)}</h3>{render(b, where=where)}</div>' for t, b in secs)


def sub_bar(items):
    return ('<div class="sub"><div class="wrap scroll">'
            + ''.join(f'<button type="button" data-go="{attr(i)}">{esc(t)}</button>' for i, t in items)
            + '</div></div>')


# ------------------------------------------------------------------ load

def load_weeks():
    weeks = {}
    for path in sorted(CONTENT.glob('week-*.md')):
        meta, body = read_doc(path)
        n = int(meta['week'])
        where = path.name
        for f in ('phase', 'title', 'short', 'cluster', 'summary', 'lede', 'links'):
            if not meta.get(f):
                problem(f'{where}: missing front matter "{f}"')
        pre, secs = split_sections(body, '## ')
        days = []
        for di, (title, dbody) in enumerate(secs, 1):
            if not title.startswith('Day '):
                problem(f'{where}: section "{title}" is not a day')
            if not dbody.strip():
                problem(f'{where}: day {di} is empty')
            if not re.search(r'^Goal:\s*\S', dbody, re.M):
                problem(f'{where}: day {di} has no "Goal:" line')
            if not re.search(r'^### Learn\b', dbody, re.M):
                problem(f'{where}: day {di} has no "### Learn" section')
            for need in ('### Do', '### Check yourself', 'Docs:'):
                if need not in dbody and not (need == '### Check yourself' and '**Review.**' in dbody):
                    problem(f'{where}: day {di} has no "{need}"')
            # The progress id comes from the number in the heading ("Day 0", "Day 6 (weekend)"),
            # so inserting a day never shifts the ids of days already ticked.
            num = re.match(r'Day (\d+)\b', title)
            dn = int(num.group(1)) if num else di
            if any(d['id'] == f'wk{n}-d{dn}' for d in days):
                problem(f'{where}: two days numbered {dn}')
            days.append({'id': f'wk{n}-d{dn}', 'title': title, 'label': title.split(':')[0], 'body': dbody})
        head, box = pre, ''
        idx = pre.find('\n### ')
        if pre.startswith('### '):
            head, box = '', pre
        elif idx >= 0:
            head, box = pre[:idx], pre[idx + 1:]
        weeks[n] = {'n': n, 'phase': int(meta.get('phase', 0)), 'meta': meta, 'head': head, 'box': box,
                    'days': days, 'where': where}
    for n in range(1, TOTAL_WEEKS + 1):
        if n not in weeks:
            problem(f'week {n}: content/week-{n:02d}.md is missing')
    return weeks


def load_phases():
    phases = []
    for n in range(1, TOTAL_PHASES + 1):
        path = CONTENT / f'phase-{n}.md'
        meta, body = read_doc(path)
        goal, secs = split_sections(body, '## ')
        p = {'n': n, 'meta': meta, 'goal': goal.strip(), 'sec': {}, 'where': path.name}
        for title, b in secs:
            kind, _, label = title.partition(':')
            p['sec'][kind.strip()] = (label.strip(), b)
        phases.append(p)
    return phases


# ---------------------------------------------------------------- render

def render_phase(p, weeks_in_phase, phases):
    n, m = p['n'], p['meta']
    k = f'p{n}'
    where = p['where']
    sec = p['sec']
    cka = m.get('cka') == 'yes'
    tag_cka = '<span class="tag" style="background:var(--accbg);border-color:var(--accbg);color:var(--onacc)">Exam gate</span>' if cka else ''
    intro = ''
    if 'Intro' in sec:
        intro = (f'<div class="band" style="padding-bottom:0"><div class="wrap">'
                 f'<p style="max-width:90ch;font-size:17px">{inline(" ".join(sec["Intro"][1].split()))}</p></div></div>')
    rows = []
    for w in weeks_in_phase:
        wid = f'{k}-w{w["n"]}'
        wm = w['meta']
        rows.append(
            f'<div class="wk" data-row="{wid}">{chk(wid, "Week %d %s" % (w["n"], wm["short"]))}<div>'
            f'<span class="wl">Week {w["n"]}</span><h3>{inline(wm["short"])}</h3><p>{inline(wm["summary"])}</p>'
            f'<div class="wkgo"><a class="btn sm" href="#week-{w["n"]}">Open week {w["n"]}, day by day</a>'
            f'<span class="small" data-ptxt="wk{w["n"]}"></span></div>'
            f'{refs_html(wm["links"], w["where"])}</div></div>')
    extra = ''
    if 'Checklist' in sec:
        title, b = sec['Checklist']
        items = ''.join(
            f'<div class="wk" data-row="{key}">{chk(key, label[:60])}<div style="align-self:center">'
            f'<p>{inline(label)}</p>{docs}</div></div>' for key, label, docs in checklist(b, k + '-'))
        extra = f'<h3 style="margin-top:28px">{inline(title)}</h3><div class="weeks">{items}</div>'
    code = render(sec['Commands'][1], where=where)
    gate_t, gate_b = sec['Gate']
    prev = ('#git', 'Git workflow') if n == 1 else (f'#phase-{n - 1}', f'Phase {n - 1}: {phases[n - 2]["meta"]["name"]}')
    nxt = ('#sources', 'Sources') if n == len(phases) else (f'#phase-{n + 1}', f'Phase {n + 1}: {phases[n]["meta"]["name"]}')
    return f'''<section data-view="phase-{n}">
  <div class="band dark"><div class="wrap ph">
    <div>
      <span class="num">{n}</span>
      <h1>{esc(m["name"])}</h1>
      <p class="lede">{inline(p["goal"])}</p>
      <div class="meta"><span class="tag">{esc(m["weeks"])}</span><span class="tag">Cluster: {esc(m["cluster"])}</span>{tag_cka}</div>
      <div class="prog"><i data-pbar="{k}" style="width:0%"></i></div>
      <p class="small" data-ptxt="{k}"></p>
      {refs_html(m["links"], where)}
    </div>
    <div class="art" data-art="{attr(m["art"])}"></div>
  </div></div>
  {sub_bar([(k + '-learn', 'Concepts'), (k + '-weeks', 'Weeks'), (k + '-code', 'Commands'), (k + '-gate', 'Gate'), (k + '-quiz', 'Quiz')])}
  {intro}
  <div class="band" id="{k}-learn"><div class="wrap">
    <h2>{inline(sec["Concepts"][0])}</h2>
    <div class="cols">{cards(sec["Concepts"][1], where)}</div>
  </div></div>
  <div class="band alt" id="{k}-weeks"><div class="wrap">
    <h2>Week by week</h2>
    <div class="weeks">{"".join(rows)}</div>
    {extra}
  </div></div>
  <div class="band" id="{k}-code"><div class="wrap">
    <h2>{inline(sec["Commands"][0])}</h2>
    <div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr))">{code}</div>
  </div></div>
  <div class="band" style="padding-top:0" id="{k}-gate"><div class="wrap">
    <div class="gate" data-row="{k}-gate"><div><div class="small">Gate · don't move on until you pass it without notes</div><h2>{inline(gate_t)}</h2><p>{inline(" ".join(gate_b.split()))}</p></div><label class="chk"><input type="checkbox" data-k="{k}-gate"> Passed</label></div>
  </div></div>
  <div class="band alt" id="{k}-quiz"><div class="wrap">
    <h2>{inline(sec["Quiz"][0])}</h2>
    {quiz_html(sec["Quiz"][1], where)}
  </div></div>
  <div class="band"><div class="wrap"><div class="pn"><a class="btn ghost" href="{prev[0]}">← {esc(prev[1])}</a><a class="btn" href="{nxt[0]}">{esc(nxt[1])} →</a></div></div></div>
</section>'''


def render_week(w, weeks, phases):
    n, m = w['n'], w['meta']
    ph = phases[w['phase'] - 1]
    pk = f'p{ph["n"]}'
    where = w['where']
    tags = [f'Phase {ph["n"]}: {esc(ph["meta"]["name"])}', f'Cluster: {esc(m["cluster"])}',
            f'{len(w["days"])} sessions']
    if m.get('branch'):
        tags.append(f'Branch: <code>{esc(m["branch"])}</code>')
    head = render(w['head'], where=where) if w['head'].strip() else ''
    box = render(w['box'], where=where) if w['box'].strip() else ''
    days = []
    for i, d in enumerate(w['days']):
        days.append(
            f'<div class="band day{" alt" if i % 2 else ""}" id="{d["id"]}" data-row="{d["id"]}"><div class="wrap">'
            f'<div class="dh"><h2>{inline(d["title"])}</h2></div>'
            f'{render(d["body"], ol_class="do", where=where + " " + d["label"])}'
            f'<label class="chk dayend"><input type="checkbox" data-k="{attr(d["id"])}"> {esc(d["label"])} done</label>'
            f'</div></div>')
    wid = f'{pk}-w{n}'
    phase_weeks = [x for x in sorted(weeks) if weeks[x]['phase'] == ph['n']]
    gate = ''
    if phase_weeks and phase_weeks[-1] == n:
        gt, gb = ph['sec']['Gate']
        gate = (f'<div class="gate" data-row="{pk}-gate"><div><div class="small">'
                f'Phase {ph["n"]} gate · pass it without notes before you move on</div><h2>{inline(gt)}</h2>'
                f'<p>{inline(" ".join(gb.split()))}</p><p style="margin-top:12px"><a href="#phase-{ph["n"]}">'
                f'Phase {ph["n"]} overview and quiz →</a></p></div>'
                f'<label class="chk"><input type="checkbox" data-k="{pk}-gate"> Passed</label></div>')
    if n == 1:
        prev = ('#phase-1', 'Phase 1 overview')
    else:
        prev = (f'#week-{n - 1}', f'Week {n - 1}: {weeks[n - 1]["meta"]["short"]}' if n - 1 in weeks else f'Week {n - 1}')
    if n == TOTAL_WEEKS:
        nxt = ('#sources', 'Sources')
    else:
        nxt = (f'#week-{n + 1}', f'Week {n + 1}: {weeks[n + 1]["meta"]["short"]}' if n + 1 in weeks else f'Week {n + 1}')
    jump = [(d['id'], d['label']) for d in w['days']] + [(f'wk{n}-end', 'Wrap-up')]
    return f'''<section data-view="week-{n}">
  <div class="band dark"><div class="wrap ph">
    <div class="wkhead">
      <span class="wl sky">Phase {ph["n"]} · Week {n}</span>
      <h1>{inline(m["title"])}</h1>
      <p class="lede">{inline(m["lede"])}</p>
      {head}
      <div class="meta">{"".join(f'<span class="tag">{t}</span>' for t in tags)}</div>
      <div class="prog"><i data-pbar="wk{n}" style="width:0%"></i></div>
      <p class="small" data-ptxt="wk{n}"></p>
      {refs_html(m["links"], where)}
    </div>
    <div class="rules">{box}</div>
  </div></div>
  {sub_bar(jump)}
  {"".join(days)}
  <div class="band alt wrapup" id="wk{n}-end"><div class="wrap">
    <h2>Wrap-up</h2>
    <div class="wk" data-row="{wid}">{chk(wid, "Week %d complete" % n)}<div><h3>Week {n} complete</h3><p>Tick this when every session is done, your work is committed and the week's branch is merged into <code>main</code>.</p></div></div>
    {gate}
  </div></div>
  <div class="band"><div class="wrap"><div class="pn"><a class="btn ghost" href="{prev[0]}">← {esc(prev[1])}</a><a class="btn" href="{nxt[0]}">{esc(nxt[1])} →</a></div></div></div>
</section>'''


def render_git():
    meta, body = read_doc(CONTENT / 'git.md')
    _, secs = split_sections(body, '## ')
    sec = {}
    for title, b in secs:
        kind, _, label = title.partition(':')
        sec[kind.strip()] = (label.strip(), b)
    art = (SRC / 'git-art.svg').read_text(encoding='utf-8')
    tags = ''.join(f'<span class="tag">{esc(t.strip())}</span>' for t in meta['tags'].split('|'))
    checks = checklist(sec['Checklist'][1], '')
    rows = ''.join(f'<div class="wk" data-row="{key}">{chk(key, label)}<p style="align-self:center">{inline(label)}</p></div>'
                   for key, label, _ in checks)
    return f'''<section data-view="git">
  <div class="band dark">
    <div class="wrap ph">
      <div>
        <span class="num">git</span>
        <h1>{inline(meta["title"])}</h1>
        <p class="lede">{inline(meta["lede"])}</p>
        <div class="meta">{tags}</div>
        <div class="prog"><i data-pbar="git" style="width:0%"></i></div>
        <p class="small" data-ptxt="git"></p>
        {refs_html(meta["links"], "git.md")}
      </div>
      <div class="art">
        {art}
      </div>
    </div>
  </div>
  <div class="band"><div class="wrap">
    <h2>{inline(sec["Concepts"][0])}</h2>
    <div class="cols">{cards(sec["Concepts"][1], "git.md")}</div>
  </div></div>
  <div class="band alt"><div class="wrap cols2">
    <div>
      <h2>{inline(sec["Rules"][0])}</h2>
      {render(sec["Rules"][1], where="git.md")}
    </div>
    <div>
      <h2>{inline(sec["Checklist"][0])}</h2>
      <div class="weeks">{rows}</div>
    </div>
  </div></div>
  <div class="band"><div class="wrap">
    <h2>{inline(sec["Commands"][0])}</h2>
    <div class="cols">{render(sec["Commands"][1], where="git.md")}</div>
  </div></div>
  <div class="band alt"><div class="wrap">
    <h2>{inline(sec["Quiz"][0])}</h2>
    {quiz_html(sec["Quiz"][1], "git.md")}
  </div></div>
</section>''', [c[0] for c in checks]


def render_sources():
    meta, body = read_doc(CONTENT / 'sources.md')
    inner = render(body, where='sources.md').replace('<ul>', '<ul class="srcs">').replace('<h2>', '<h2 style="margin-top:32px">')
    return f'''<section data-view="sources">
  <div class="band dark"><div class="wrap">
    <h1>{inline(meta["title"])}</h1>
    <p class="lede">{inline(meta["lede"])}</p>
  </div></div>
  <div class="band"><div class="wrap">
    {inner}
  </div></div>
</section>'''


def render_baseline():
    meta, body = read_doc(CONTENT / 'baseline.md')
    pre, secs = split_sections(body, '## ')
    bands = []
    if pre.strip():
        bands.append(f'<div class="band"><div class="wrap">{render(pre, where="baseline.md")}</div></div>')
    for i, (title, b) in enumerate(secs):
        bands.append(f'<div class="band{" alt" if i % 2 == 0 else ""}"><div class="wrap">'
                     f'<h2>{inline(title)}</h2>{render(b, where="baseline.md")}</div></div>')
    return f'''<section data-view="baseline">
  <div class="band dark"><div class="wrap">
    <h1>{inline(meta["title"])}</h1>
    <p class="lede">{inline(meta["lede"])}</p>
  </div></div>
  {"".join(bands)}
</section>'''


def check_anchors(page):
    """Every internal #link must name a page (view); every data-go must name an id."""
    markup = re.sub(r'<(script|style)\b.*?</\1>', '', page, flags=re.S)
    views = set(re.findall(r'data-view="([^"]+)"', markup))
    ids = set(re.findall(r'\sid="([^"]+)"', markup))
    for target in sorted(set(re.findall(r'href="#([^"]*)"', markup))):
        if target not in views:
            problem(f'internal link "#{target}" does not match any page route')
    for target in sorted(set(re.findall(r'data-go="([^"]*)"', markup))):
        if target not in ids:
            problem(f'data-go="{target}" does not match any element id')
    for sel in sorted(set(re.findall(r'<option value="([^"]+)"', markup))):
        if sel not in views:
            problem(f'week picker option "{sel}" does not match any page route')
    if 'claude.ai/artifact' in page:
        problem('page contains a claude.ai/artifact URL (those documents are private)')


def build():
    lint_content()
    load_links()
    weeks = load_weeks()
    phases = load_phases()
    by_phase = {p['n']: [weeks[n] for n in sorted(weeks) if weeks[n]['phase'] == p['n']] for p in phases}

    git_html, git_items = render_git()
    phases_html = '\n'.join(render_phase(p, by_phase[p['n']], phases) for p in phases)
    weeks_html = '\n'.join(render_week(weeks[n], weeks, phases) for n in sorted(weeks))

    # progress items: keep the original ids, add one per day
    items = {}
    for p in phases:
        k = f'p{p["n"]}'
        ids = [f'{k}-w{w["n"]}' for w in by_phase[p['n']]]
        if 'Checklist' in p['sec']:
            ids += [key for key, _, _ in checklist(p['sec']['Checklist'][1], k + '-')]
        ids.append(f'{k}-gate')
        ids += [d['id'] for w in by_phase[p['n']] for d in w['days']]
        items[k] = ids
    items['git'] = git_items
    for n in sorted(weeks):
        items[f'wk{n}'] = [d['id'] for d in weeks[n]['days']]
    data = {
        'items': items,
        'phases': [{'n': p['n'], 'name': p['meta']['name'], 'weeks': p['meta']['weeks'], 'span': int(p['meta']['span']),
                    'cka': p['meta'].get('cka') == 'yes', 'weekNums': [w['n'] for w in by_phase[p['n']]]} for p in phases],
        'weeks': [{'n': n, 'phase': weeks[n]['phase'], 'short': weeks[n]['meta']['short'],
                   'days': [{'id': d['id'], 'title': strip_tags(inline(d['title']))} for d in weeks[n]['days']]}
                  for n in sorted(weeks)],
    }

    nav_phases = '\n'.join(f'      <a href="#phase-{p["n"]}">{p["n"]} {esc(p["meta"]["name"])}</a>' for p in phases)
    opts = ['      <option value="">Weeks…</option>']
    for p in phases:
        opts.append(f'      <optgroup label="Phase {p["n"]}: {attr(p["meta"]["name"])}">')
        for w in by_phase[p['n']]:
            opts.append(f'        <option value="week-{w["n"]}">Week {w["n"]} · {esc(strip_tags(inline(w["meta"]["short"])))}</option>')
        opts.append('      </optgroup>')
    idx = []
    for p in phases:
        lis = ''.join(f'<li><a href="#week-{w["n"]}"><b>W{w["n"]}</b><span>{inline(w["meta"]["short"])}</span>'
                      f'<span class="small" data-pshort="wk{w["n"]}"></span></a></li>' for w in by_phase[p['n']])
        idx.append(f'<div><h3><a href="#phase-{p["n"]}">Phase {p["n"]}: {esc(p["meta"]["name"])}</a></h3><ol>{lis}</ol></div>')
    home_weeks = ('      <h2 style="margin-top:40px">Every week, day by day</h2>\n'
                  '      <p>Each week has about five evening sessions and one longer weekend session, each with a goal, '
                  'explained concepts, numbered steps with copyable commands, a check-yourself list and links to the official docs.</p>\n'
                  f'      <div class="wkidx">{"".join(idx)}</div>')

    meta_tag = ('<meta name="claude:search" content="A self-paced study site for a 34-week Kubernetes course: K3s foundations, '
                'the CKA exam, Istio service mesh, KubeVirt virtual machines, a GitOps capstone and infrastructure as code with '
                'Terraform and Terragrunt, all tracked in one git repo. '
                'All 34 weeks have their own week-by-week page with a day-by-day plan: about six sessions a week, each with a goal, '
                'explained concepts, numbered lab steps with copyable commands and manifests for K3s and kubeadm on Rocky Linux, Terraform and Terragrunt code for KVM VMs, '
                'break-it exercises, collapsed reference solutions, check-yourself questions and links to the official docs. '
                'Each phase has an overview, a gate and a short quiz, plus timed CKA drills, a CKA exam practice timer and progress tracking. '
                'Deep blue poster style with a roadmap illustration; it works side by side with an editor or terminal.">')

    js = (SRC / 'app.js').read_text(encoding='utf-8')
    css = (SRC / 'style.css').read_text(encoding='utf-8')
    tpl = (SRC / 'template.html').read_text(encoding='utf-8')
    data_json = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    parts = {'META': meta_tag, 'CSS': css.rstrip('\n'), 'NAVPHASES': nav_phases, 'WEEKOPTIONS': '\n'.join(opts),
             'HOMEWEEKS': home_weeks, 'GIT': git_html, 'PHASES': phases_html, 'WEEKS': weeks_html,
             'BASELINE': render_baseline(), 'SOURCES': render_sources(), 'DATA': data_json, 'JS': js.rstrip('\n')}
    out = tpl
    for k, v in parts.items():
        marker = f'<!--@{k}-->'
        if marker not in out:
            problem(f'template: marker {marker} missing')
        out = out.replace(marker, v, 1)
    check_anchors(out)
    return out, weeks


def script_hashes(page):
    """CSP source list of sha256 hashes, one per executable inline <script>."""
    found = re.findall(r'<script>(.*?)</script>', page, re.S)
    return ' '.join(f"'sha256-{base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()}'"
                    for js in found)


def out_path():
    """index.html next to this script, or inside the folder given by --out DIR."""
    if '--out' not in sys.argv:
        return OUT
    i = sys.argv.index('--out')
    if i + 1 >= len(sys.argv):
        sys.exit('build.py: --out needs a folder name')
    return pathlib.Path(sys.argv[i + 1]).resolve() / 'index.html'


def main():
    out, weeks = build()
    check_only = '--check' in sys.argv
    target = out_path()
    if PROBLEMS and target == OUT and not check_only:
        check_only = True
        print(f'build.py: {len(PROBLEMS)} problem(s): not overwriting {OUT.name}', file=sys.stderr)
    if not check_only:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(out, encoding='utf-8')
        if target != OUT and STATIC.is_dir():
            # Host config such as Cloudflare Pages' _headers goes beside the page.
            for f in sorted(STATIC.iterdir()):
                if f.name == '_headers':
                    text = f.read_text(encoding='utf-8').replace('{{SCRIPT_HASHES}}', script_hashes(out))
                    (target.parent / f.name).write_text(text, encoding='utf-8')
                elif f.is_file():
                    shutil.copyfile(f, target.parent / f.name)
    days = sum(len(w['days']) for w in weeks.values())
    print(f'{"checked" if check_only else "wrote " + str(target)}: '
          f'{len(weeks)} weeks, {days} days, {len(out) // 1024} KiB')
    for p in PROBLEMS:
        print('problem:', p, file=sys.stderr)
    return 1 if PROBLEMS else 0


if __name__ == '__main__':
    sys.exit(main())
