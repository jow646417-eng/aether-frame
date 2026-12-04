(function () {
  'use strict';

  const EUROPE_PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
  const MAX_ROWS = 8;
  const MAX_INPUT_LENGTH = 16000;
  const MAX_TITLE_LENGTH = 500;
  const TITLE_PAGE_SIZE = 50;
  const DOI_URL_PREFIX = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i;
  const DOI_LABEL = /^doi\s*:\s*/i;
  const DOI_SHAPE = /^10\.\d{4,9}\/(?=[-._;()/:a-z0-9+&=~\[\]]*[a-z0-9])[-._;()/:a-z0-9+&=~\[\]]+$/i;
  const INLINE_DOI = /10\.\d{4,9}(?:\/|%2f)(?:[-._()/:a-z0-9%+&=~\[\]]|;(?!\s*(?:https?:\/\/|(?:doi\s*:\s*)?10\.\d{4,9}(?:\/|%2f))))+/gi;
  const TARGET_DESCRIPTORS = {
    human: new Set(['humans']),
    animal: new Set([
      'animals', 'disease models, animal', 'mice', 'rats', 'zebrafish',
      'drosophila melanogaster', 'rabbits', 'dogs', 'cattle', 'swine',
      'guinea pigs', 'cricetinae',
    ]),
    cell: new Set([
      'cell line', 'cell line, tumor', 'cells, cultured',
      'primary cell culture', 'organoids',
    ]),
  };

  function failure(message, context) {
    return Object.assign(new Error(message), context);
  }

  function textOnly(value) {
    if (typeof value !== 'string') return '';
    const template = document.createElement('template');
    template.innerHTML = value;
    template.content.querySelectorAll('script, style, noscript').forEach(node => node.remove());
    return (template.content.textContent || '').replace(/\s+/gu, ' ').trim();
  }

  function comparisonTitle(value) {
    return textOnly(value)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\p{P}+/gu, ' ')
      .trim()
      .replace(/\s+/gu, ' ');
  }

  function trimCitationPunctuation(value) {
    const unclosed = { ')': 0, ']': 0 };
    for (const char of value) {
      if (char === '(') unclosed[')']++;
      else if (char === '[') unclosed[']']++;
      else if (Object.hasOwn(unclosed, char)) unclosed[char]--;
    }
    const trailingPunctuation = '.,;:!?}>”"\'';
    let end = value.length;
    while (end > 0) {
      const char = value[end - 1];
      if (trailingPunctuation.includes(char)) {
        end--;
      } else if (unclosed[char] < 0) {
        unclosed[char]++;
        end--;
      } else {
        break;
      }
    }
    return value.slice(0, end);
  }

  function normalizeDoi(value, trimPunctuation = true) {
    if (typeof value !== 'string') return null;
    let doi = value.trim().replace(DOI_LABEL, '');
    if (trimPunctuation) doi = doi.replace(/^[<([{“"']+/, '');
    if (DOI_URL_PREFIX.test(doi)) {
      doi = doi.replace(DOI_URL_PREFIX, '').split(/[?#]/, 1)[0];
    }
    try {
      doi = decodeURIComponent(doi);
    } catch {
      return null;
    }
    doi = (trimPunctuation ? trimCitationPunctuation(doi) : doi).toLowerCase();
    return DOI_SHAPE.test(doi) ? doi : null;
  }

  function looksLikeDoi(value) {
    const candidate = value.trim()
      .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/u, '')
      .replace(/^[<([{“"'`*]+/, '');
    return DOI_LABEL.test(candidate) || DOI_URL_PREFIX.test(candidate) || /^10\.\S/.test(candidate);
  }

  function missingDoi(line) {
    return failure(`${line}번째 줄에서 DOI를 찾지 못했어요. DOI는 보통 10.으로 시작해요.`, { line });
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) {
      throw failure('DOI를 한 개 이상 입력해 주세요.', { line: null });
    }
    if (text.length > MAX_INPUT_LENGTH) {
      throw failure(`한 번에 ${MAX_INPUT_LENGTH.toLocaleString('ko-KR')}자까지 입력할 수 있어요.`, { line: null });
    }

    const rows = [];
    const byDoi = new Map();
    let firstNonemptyLine = null;
    function addRow(line, title, doi) {
      const key = title ? comparisonTitle(title) : '';
      const entries = byDoi.get(doi) || new Map();
      if (entries.has(key) || (!key && entries.size > 0)) return;

      const untitled = entries.get('');
      if (key && untitled) {
        untitled.title = title;
        untitled.line = line;
        entries.delete('');
        entries.set(key, untitled);
        return;
      }

      if (rows.length >= MAX_ROWS) {
        throw failure(`한 번에 인용 항목을 최대 ${MAX_ROWS}개까지 검사할 수 있어요.`, { line });
      }
      const row = { line, title, doi };
      rows.push(row);
      entries.set(key, row);
      byDoi.set(doi, entries);
    }

    for (const [index, raw] of text.split(/\r\n|[\r\n]/).entries()) {
      const line = index + 1;
      const value = raw.trim();
      if (!value) continue;
      firstNonemptyLine ??= line;

      const separator = value.lastIndexOf('|');
      const rightSide = separator >= 0 ? value.slice(separator + 1).trim() : '';
      const missingRightSide = !rightSide && separator > 0 && value.indexOf('|') === separator;
      if (separator >= 0 && (looksLikeDoi(rightSide) || missingRightSide)) {
        const title = value.slice(0, separator).trim();
        const doi = normalizeDoi(rightSide);
        if (!comparisonTitle(title) || !doi) {
          throw failure(`${line}번째 줄에 ‘논문 제목 | DOI’ 형식으로 입력해 주세요.`, { line });
        }
        addRow(line, title, doi);
        continue;
      }

      const dois = [...value.matchAll(INLINE_DOI)].map(match => normalizeDoi(match[0])).filter(Boolean);
      if (!dois.length && looksLikeDoi(value)) throw missingDoi(line);
      for (const doi of dois) addRow(line, null, doi);
    }
    if (!rows.length) throw missingDoi(firstNonemptyLine);
    return rows.sort((a, b) => a.line - b.line);
  }

  function sourceRank(record) {
    if (record.source === 'MED') return 0;
    if (record.source === 'PPR') return 2;
    return 1;
  }

  function compareRecords(a, b) {
    return sourceRank(a) - sourceRank(b)
      || Number(Boolean(b.title)) - Number(Boolean(a.title))
      || Number(Boolean(b.meshHeadingList?.meshHeading?.length)) - Number(Boolean(a.meshHeadingList?.meshHeading?.length))
      || String(a.source || '').localeCompare(String(b.source || ''), 'en')
      || String(a.id || a.pmid || a.pmcid || '').localeCompare(String(b.id || b.pmid || b.pmcid || ''), 'en')
      || String(a.title || '').localeCompare(String(b.title || ''), 'en');
  }

  async function queryEuropePmc(query, resultType, pageSize, signal) {
    const url = new URL(EUROPE_PMC);
    url.searchParams.set('query', query);
    url.searchParams.set('resultType', resultType);
    url.searchParams.set('format', 'json');
    url.searchParams.set('pageSize', String(pageSize));

    let response;
    try {
      response = await fetch(url, { signal });
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error;
      throw failure('Europe PMC에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', { code: 'network' });
    }
    if (!response.ok) {
      throw failure(`Europe PMC가 조회를 완료하지 못했어요. (HTTP ${response.status})`, { code: 'api' });
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error;
      throw failure('Europe PMC 응답을 읽을 수 없어요.', { code: 'api' });
    }
    const records = data?.resultList?.result;
    if (!Array.isArray(records) || !records.every(record => record && typeof record === 'object' && !Array.isArray(record))) {
      throw failure('Europe PMC의 검색 결과 형식이 예상과 달라요.', { code: 'api' });
    }
    return { records, hitCount: Number(data.hitCount) };
  }

  async function lookup(doi, signal) {
    const canonicalDoi = normalizeDoi(doi);
    if (!canonicalDoi) {
      throw failure('올바른 DOI 형식이 필요해요.', { code: 'invalid-doi' });
    }
    const { records } = await queryEuropePmc(`DOI:"${canonicalDoi}"`, 'core', 5, signal);
    const matches = records.filter(record => normalizeDoi(record.doi, false) === canonicalDoi).sort(compareRecords);
    return matches.length > 0
      ? { status: 'found', record: matches[0] }
      : { status: 'not-found', record: null };
  }

  function getMetadata(record) {
    return {
      title: textOnly(record?.title),
      authors: textOnly(record?.authorString),
      journal: textOnly(record?.journalTitle || record?.journalInfo?.journal?.title || record?.journalInfo?.journal?.medlineAbbreviation),
      year: record?.pubYear != null ? String(record.pubYear) : '',
      doi: normalizeDoi(record?.doi, false),
      pmid: record?.pmid != null ? String(record.pmid) : '',
      source: textOnly(record?.source),
    };
  }

  async function searchTitle(text, signal) {
    if (typeof text !== 'string' || !text.trim()) {
      throw failure('검색할 논문 제목을 입력해 주세요.', { code: 'invalid-title' });
    }
    if (text.trim().length > MAX_TITLE_LENGTH) {
      throw failure(`논문 제목은 ${MAX_TITLE_LENGTH}자까지 입력할 수 있어요.`, { code: 'invalid-title' });
    }
    const title = textOnly(text.trim());
    const key = comparisonTitle(text);
    const words = key.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    if (words.join('').length < 3) {
      throw failure('완전한 논문 제목을 입력해 주세요.', { code: 'invalid-title' });
    }

    const query = `TITLE:"${words.join(' ')}"`;
    const { records, hitCount } = await queryEuropePmc(query, 'lite', TITLE_PAGE_SIZE, signal);
    const candidates = records.filter(record => comparisonTitle(record.title) === key).sort(compareRecords);
    const matchesByDoi = new Map();
    let doiLessCount = 0;
    for (const record of candidates) {
      const metadata = getMetadata(record);
      if (!metadata.doi) doiLessCount++;
      else if (!matchesByDoi.has(metadata.doi)) matchesByDoi.set(metadata.doi, metadata);
    }

    return {
      title,
      matches: [...matchesByDoi.values()].slice(0, MAX_ROWS),
      doiLessCount,
      truncated: matchesByDoi.size > MAX_ROWS || hitCount > records.length,
    };
  }

  function extractEvidence(record) {
    const headings = record?.meshHeadingList?.meshHeading;
    if (!Array.isArray(headings)) return [];
    const descriptors = headings.map(heading => textOnly(heading?.descriptorName)).filter(Boolean);
    return Object.entries(TARGET_DESCRIPTORS).flatMap(([type, names]) => {
      const matches = [...new Set(descriptors.filter(descriptor => names.has(descriptor.toLowerCase())))];
      return matches.length > 0 ? [{ type, descriptors: matches }] : [];
    });
  }

  function inspect(record, providedTitle, claimedTarget) {
    const submitted = textOnly(providedTitle);
    const registered = textOnly(record?.title);
    const submittedKey = comparisonTitle(providedTitle);
    const registeredKey = comparisonTitle(record?.title);
    let titleStatus = 'not-provided';
    if (submittedKey) {
      titleStatus = !registeredKey ? 'unavailable' : submittedKey === registeredKey ? 'match' : 'different';
    }

    const evidence = extractEvidence(record);
    const claimed = Object.hasOwn(TARGET_DESCRIPTORS, claimedTarget) ? claimedTarget : null;
    let targetStatus = 'not-claimed';
    if (claimed) {
      if (!evidence.length) targetStatus = 'unavailable';
      else if (evidence.length > 1) targetStatus = 'mixed';
      else targetStatus = evidence[0].type === claimed ? 'supported' : 'not-supported';
    }

    return {
      title: { status: titleStatus, submitted, registered },
      target: { status: targetStatus, claimed, evidence },
      metadata: getMetadata(record),
    };
  }

  window.CitationChecker = Object.freeze({ parse, lookup, inspect, searchTitle });
}());
