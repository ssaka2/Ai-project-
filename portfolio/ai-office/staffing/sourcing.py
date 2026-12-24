"""Read-only US job discovery. Only provider API URLs are ever requested."""
from html import unescape
from html.parser import HTMLParser
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, build_opener
from http.client import HTTPException


_MAX_BYTES = 8 * 1024 * 1024
_MAX_JOBS = 100
_ENDPOINTS = {
    'greenhouse': 'https://boards-api.greenhouse.io/v1/boards/{}/jobs?content=true',
    'lever': 'https://api.lever.co/v0/postings/{}?mode=json&limit=250',
}
_US = r'(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)'
_STATES = set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN '
               'MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA '
               'WA WV WI WY').split())


_STATE_NAMES = set((
    'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|'
    'Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|'
    'Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|'
    'New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|'
    'Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|'
    'West Virginia|Wisconsin|Wyoming'
).casefold().split('|'))


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def _plain(value):
    if not isinstance(value, str):
        return ''
    parser = _Text()
    parser.feed(unescape(value[:80000]))
    parser.close()
    return ' '.join(' '.join(parser.parts).split())[:20000]


def _field(value, limit=250):
    return ' '.join(value.split())[:limit] if isinstance(value, str) else ''


def _in_us(location, country):
    # Do not infer US eligibility from a bare "Remote" or a company address.
    if country:
        return bool(re.fullmatch(_US, country, re.I))
    if re.search(r'(?<!\w)' + _US + r'(?!\w)', location, re.I):
        return True
    tail = location.rsplit(',', 1)[-1].strip()
    region = re.sub(r'(?:\s+\d{5}(?:-\d{4})?)?(?:\s*\([^()]*\))?$', '', tail).strip()
    if ',' in location and region.upper() in _STATES:
        return True
    # Georgia alone may refer to the country. Require explicit US evidence in that case.
    return region.casefold() in _STATE_NAMES and (',' in location or region.casefold() != 'georgia')


def _url(value):
    if (not isinstance(value, str) or len(value) > 3000 or
            re.search(r'[\s\\\x00-\x1f\x7f]', value)):
        raise ValueError('Provide a valid HTTPS job link.')
    parts = urlsplit(value)
    host = parts.hostname or ''
    if (parts.scheme != 'https' or parts.username is not None or
            parts.port not in (None, 443) or
            not re.fullmatch(r'(?:[a-z0-9-]+\.)+[a-z]{2,63}', host) or
            host.endswith(('.local', '.localhost', '.internal'))):
        raise ValueError('Provide an HTTPS job link on a public domain.')
    return parts


def job_key(job: dict) -> str:
    """Remove known tracking fields, retaining requisition IDs and hash routes."""
    parts = _url(job.get('url'))
    params = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
              if not k.lower().startswith('utm_') and
              k.lower() not in {'gh_src', 'lever-source', 'gclid', 'fbclid'}]
    path = parts.path.rstrip('/')
    if parts.hostname == 'jobs.lever.co':
        path = path.removesuffix('/apply')
    fragment = parts.fragment if '/' in parts.fragment or '?' in parts.fragment else ''
    return urlunsplit(('https', parts.hostname, path, urlencode(sorted(params)), fragment))


def normalize_job(job: dict) -> dict:
    """Validate manual or feed input and retain only fields used for matching."""
    if not isinstance(job, dict):
        raise ValueError('Expected a job object.')
    company, title, location = (_field(job.get(k)) for k in ('company', 'title', 'location'))
    country = _field(job.get('country'))
    if not company or not title:
        raise ValueError('Company and job title are required.')
    if not _in_us(location, country):
        raise ValueError('Specify a US location or confirmed US country.')
    link = job.get('url')
    _url(link)
    sponsorship = _field(job.get('sponsorship')).lower() or 'unknown'
    if sponsorship not in ('yes', 'no', 'unknown'):
        raise ValueError('Sponsorship must be yes, no or unknown.')
    remote = job.get('remote')
    if remote is None:
        remote = bool(re.search(r'\bremote\b', location, re.I))
    if not isinstance(remote, bool):
        raise ValueError('Remote must be a boolean.')
    return dict(company=company, title=title, location=location or 'United States',
                description=_field(job.get('description'), 20000), url=link,
                country='US', remote=remote, sponsorship=sponsorship)


def _convert(provider, board, row):
    if provider == 'greenhouse':
        location = row.get('location')
        return normalize_job(dict(company=_field(row.get('company_name')) or board,
                                  title=row.get('title'), url=row.get('absolute_url'),
                                  location=location.get('name') if isinstance(location, dict) else '',
                                  description=_plain(row.get('content'))))
    categories = row.get('categories')
    sections = row.get('lists')
    details = [_field(row.get('descriptionPlain'), 20000) or _plain(row.get('description'))]
    if isinstance(sections, list):
        for section in sections[:30]:
            if isinstance(section, dict):
                details.extend([_field(section.get('text')), _plain(section.get('content'))])
    details.append(_field(row.get('additionalPlain'), 20000) or _plain(row.get('additional')))
    workplace = row.get('workplaceType')
    return normalize_job(dict(company=board, title=row.get('text'),
                              url=row.get('hostedUrl') or row.get('applyUrl'),
                              location=categories.get('location') if isinstance(categories, dict) else '',
                              country=row.get('country'), description=' '.join(details),
                              remote=workplace == 'remote' if workplace in ('remote', 'hybrid', 'on-site') else None))


def fetch_jobs(provider: str, board: str) -> list[dict]:
    """Read one bounded feed. Skip malformed rows, ambiguous locations and duplicate links."""
    if not isinstance(provider, str) or provider not in _ENDPOINTS:
        raise ValueError('Choose greenhouse or lever.')
    if not isinstance(board, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}', board):
        raise ValueError('Enter only the employer board slug, without a URL.')
    url = _ENDPOINTS[provider].format(board)
    try:
        with build_opener(_NoRedirect()).open(url, timeout=10) as response:
            raw = response.read(_MAX_BYTES + 1)
        if len(raw) > _MAX_BYTES:
            raise ValueError('Feed exceeded 8 MiB. Use manual import.')
        payload = json.loads(raw)
    except (OSError, HTTPException, UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ValueError('Could not read the job board. Check its slug and try again.') from exc
    rows = payload.get('jobs') if provider == 'greenhouse' and isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        raise ValueError('Unexpected job board response.')
    unique = {}
    for row in rows[:1000]:
        if not isinstance(row, dict):
            continue
        try:
            if row.get('closed') is True or row.get('status') == 'closed':
                url = row.get('absolute_url') if provider == 'greenhouse' else row.get('hostedUrl') or row.get('applyUrl')
                job = dict(url=url, closed=True)
            else:
                job = _convert(provider, board, row)
                identifier = row.get('id')
                if isinstance(identifier, str) or type(identifier) is int:
                    job['postingId'] = str(identifier).strip()
            key = job_key(job)
            if job.get('closed') or key not in unique:
                unique[key] = job
        except ValueError:
            continue
        if len(unique) == _MAX_JOBS:
            break
    return list(unique.values())
