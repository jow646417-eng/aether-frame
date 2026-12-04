"use strict";

const form = document.querySelector("#checker-form");
const input = document.querySelector("#references");
const claim = document.querySelector("#claim-target");
const checkButton = document.querySelector("#check");
const validation = document.querySelector("#validation");
const results = document.querySelector("#results");
const progress = document.querySelector("#progress");
const list = document.querySelector("#result-list");
const summary = document.querySelector("#summary");
let request = null;

const examples = {
  match: "Grip strength and hand dominance: challenging the 10% rule. | 10.5014/ajot.43.7.444",
  mismatch: "Voluntary Wheel Running in Humans. | 10.1002/9780470942390.mo140295",
};

const titleLabels = {
  match: "제목 일치", different: "제목 불일치", "not-provided": "제목 미입력", unavailable: "등록 제목 확인 불가",
};
const targetLabels = {
  supported: "선택 대상 표목 있음", mixed: "여러 대상 표목 있음", "not-supported": "선택 대상 표목 없음",
  unavailable: "연구 대상 표목 확인 불가", "not-claimed": "대상 비교 미선택",
};
const types = { human: "사람", animal: "비인간 동물", cell: "세포·세포주" };

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function detail(label, value) {
  const p = node("p", undefined, "detail");
  p.append(node("strong", label), document.createTextNode(value));
  return p;
}

function badge(label, tone) {
  return node("span", label, "badge " + (tone || ""));
}

function basicCard(row) {
  const article = node("article", undefined, "panel card");
  article.dataset.doi = row.doi;
  return article;
}

function recordCard(row, data) {
  const check = window.CitationChecker.inspect(data, row.title, claim.value);
  const { title, target, metadata } = check;
  const card = basicCard(row);
  const status = node("div", undefined, "statuses");
  const titleBadge = badge(titleLabels[title.status], title.status === "match" ? "good" : title.status === "different" ? "warn" : "");
  titleBadge.dataset.titleStatus = title.status;
  const targetTone = target.status === "supported" ? "good" : target.status === "not-supported" ? "warn" : "";
  const targetBadge = badge(targetLabels[target.status], targetTone);
  targetBadge.dataset.targetStatus = target.status;
  status.append(titleBadge, targetBadge);
  card.append(status);
  if (title.status === "different" || target.status === "not-supported") card.classList.add("warning");

  card.append(node("h3", title.registered || "등록 제목 확인 불가"));
  const bibliographic = [metadata.authors, metadata.journal, metadata.year].filter(Boolean).join(" · ");
  if (bibliographic) card.append(node("p", bibliographic, "metadata"));
  card.append(node("p", "DOI " + row.doi, "doi"));
  if (title.status === "different") card.append(detail("입력 제목  ", title.submitted));
  if (target.claimed) card.append(detail("입력한 연구 대상  ", types[target.claimed]));
  if (target.evidence.length) {
    const proof = target.evidence.map(entry => types[entry.type] + " (" + entry.descriptors.join(", ") + ")").join(" · ");
    card.append(detail("공개 기록의 MeSH 표목  ", proof));
  } else {
    card.append(detail("공개 기록의 MeSH 표목  ", "이 앱에서 확인하는 대상 표목을 찾지 못했어요."));
  }
  if (target.status === "not-supported" || target.status === "mixed") {
    card.append(node("p", "공개 기록에서 찾은 표목을 바탕으로 원자료의 연구 방법을 다시 확인하세요.", "detail"));
  }
  const url = metadata.pmid
    ? "https://europepmc.org/article/MED/" + encodeURIComponent(metadata.pmid)
    : "https://doi.org/" + row.doi.split("/").map(encodeURIComponent).join("/");
  const link = node("a", metadata.pmid ? "Europe PMC 논문 기록 열기" : "DOI 원자료 열기");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  card.append(link);
  return card;
}

function unavailableCard(row, status) {
  const card = basicCard(row);
  card.classList.add("warning");
  const isMissing = status === "not-found";
  card.append(
    badge(isMissing ? "검색 결과 없음" : "조회 실패", "warn"),
    node("h3", row.title || row.doi),
    node("p", row.doi, "doi"),
    node("p", isMissing
      ? "Europe PMC에서 이 DOI와 정확히 일치하는 기록을 찾지 못했어요. DOI를 확인하거나 출판사 기록을 찾아보세요."
      : "Europe PMC에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 확인하세요.", "detail"),
  );
  return card;
}

function resetResults() {
  request?.abort();
  request = null;
  checkButton.disabled = false;
  checkButton.textContent = "인용 확인";
  validation.hidden = true;
  validation.textContent = "";
  input.removeAttribute("aria-invalid");
  list.replaceChildren();
  results.hidden = true;
  progress.textContent = "";
}

document.querySelectorAll("[data-example]").forEach(button => {
  button.addEventListener("click", () => {
    resetResults();
    input.value = examples[button.dataset.example];
    claim.value = "human";
    input.focus();
  });
});
document.querySelector("#clear").addEventListener("click", () => {
  form.reset();
  resetResults();
  input.focus();
});
input.addEventListener("input", resetResults);
claim.addEventListener("change", resetResults);

form.addEventListener("submit", async event => {
  event.preventDefault();
  resetResults();
  let rows;
  try {
    rows = window.CitationChecker.parse(input.value);
  } catch (error) {
    validation.textContent = error.message;
    validation.hidden = false;
    input.setAttribute("aria-invalid", "true");
    input.focus();
    return;
  }

  const controller = new AbortController();
  request = controller;
  checkButton.disabled = true;
  checkButton.textContent = "조회 중…";
  progress.textContent = "Europe PMC에서 논문을 찾는 중이에요.";

  const unique = [...new Set(rows.map(row => row.doi))];
  const responses = await Promise.allSettled(unique.map(doi => window.CitationChecker.lookup(doi, controller.signal)));
  if (request !== controller) return;
  const byDoi = new Map(unique.map((doi, index) => [doi, responses[index]]));
  let found = 0;
  const cards = rows.map(row => {
    const response = byDoi.get(row.doi);
    if (response.status === "fulfilled" && response.value.status === "found") {
      found += 1;
      return recordCard(row, response.value.record);
    }
    return unavailableCard(row, response.status === "fulfilled" ? response.value.status : "error");
  });
  list.replaceChildren(...cards);
  summary.textContent = "입력 " + rows.length + "건 중 논문 기록 " + found + "건을 찾았어요.";
  results.hidden = false;
  checkButton.disabled = false;
  checkButton.textContent = "인용 확인";
  request = null;
  progress.textContent = summary.textContent;
  document.querySelector("#results-title").focus();
});

const titleForm = document.querySelector("#title-form");
const paperTitle = document.querySelector("#paper-title");
const titleSearch = document.querySelector("#title-search");
const titleFeedback = document.querySelector("#title-feedback");
const titleResults = document.querySelector("#title-results");
let titleRequest = null;

function clearTitleSearch() {
  titleRequest?.abort();
  titleRequest = null;
  paperTitle.removeAttribute("aria-invalid");
  titleFeedback.classList.remove("title-error");
  titleFeedback.textContent = "";
  titleResults.replaceChildren();
  titleResults.hidden = true;
  titleSearch.disabled = false;
  titleSearch.textContent = "제목 검색";
}

function titleCandidate(record) {
  const card = node("article", undefined, "title-candidate");
  card.dataset.candidateDoi = record.doi;
  const metadata = [record.authors, record.journal, record.year].filter(Boolean).join(" · ");
  const use = node("button", "DOI 추가하고 검사", "primary");
  use.type = "button";
  use.dataset.useDoi = record.doi;
  use.addEventListener("click", () => {
    const citation = record.title + " | " + record.doi;
    const existing = input.value.trim();
    if (!existing.split(/\r?\n/).some(line => line.trim() === citation)) {
      input.value = existing ? existing + "\n" + citation : citation;
    }
    form.requestSubmit();
  });
  card.append(node("h3", record.title));
  if (metadata) card.append(node("p", metadata, "metadata"));
  card.append(node("p", "DOI " + record.doi, "doi"), use);
  return card;
}

paperTitle.addEventListener("input", clearTitleSearch);
document.querySelector("#title-example").addEventListener("click", () => {
  clearTitleSearch();
  paperTitle.value = examples.match.split(" | ")[0];
  paperTitle.focus();
});

titleForm.addEventListener("submit", async event => {
  event.preventDefault();
  clearTitleSearch();
  const controller = new AbortController();
  titleRequest = controller;
  titleSearch.disabled = true;
  titleSearch.textContent = "검색 중…";
  titleFeedback.textContent = "Europe PMC에서 제목을 찾는 중이에요.";
  try {
    const { matches, doiLessCount, truncated } = await window.CitationChecker.searchTitle(paperTitle.value, controller.signal);
    if (titleRequest !== controller) return;
    const summary = matches.length
      ? "제목이 일치하고 DOI가 있는 후보 " + matches.length + "건을 찾았어요."
      : "조회한 기록에서 제목이 일치하고 DOI가 있는 논문을 찾지 못했어요. 제목 전체와 철자를 확인하세요.";
    const missing = doiLessCount ? " 제목이 일치하지만 DOI 정보가 없는 기록 " + doiLessCount + "건은 후보에서 제외했어요." : "";
    titleFeedback.textContent = summary + missing + (truncated ? " 검색 범위 밖에 추가 기록이 있을 수 있어요." : "");
    titleResults.replaceChildren(...matches.map(titleCandidate));
    titleResults.hidden = !matches.length;
  } catch (error) {
    if (titleRequest !== controller) return;
    titleFeedback.classList.add("title-error");
    titleFeedback.textContent = error.message;
    if (error.code === "invalid-title") {
      paperTitle.setAttribute("aria-invalid", "true");
      paperTitle.focus();
    }
  } finally {
    if (titleRequest === controller) {
      titleRequest = null;
      titleSearch.disabled = false;
      titleSearch.textContent = "제목 검색";
    }
  }
});
