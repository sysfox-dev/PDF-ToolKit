use serde::{Deserialize, Serialize};

use super::convert::extract_pages_structured;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WordDiffToken {
    /// `"equal"` | `"added"` | `"removed"`
    pub tag: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDiffSummary {
    pub page_index: usize,
    pub status: String,
    pub added_lines: Vec<String>,
    pub removed_lines: Vec<String>,
    #[serde(default)]
    pub word_diffs: Vec<Vec<WordDiffToken>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub left_page_count: usize,
    pub right_page_count: usize,
    pub changed_pages: usize,
    pub pages: Vec<PageDiffSummary>,
}

/// Compare two PDFs page by page, producing structured LCS line diffs and word-level inline diffs.
pub fn diff_pdfs(left: &[u8], right: &[u8]) -> Result<DiffResult, String> {
    let left_pages = extract_pages_structured(left, None)?;
    let right_pages = extract_pages_structured(right, None)?;

    let left_page_count = left_pages.len();
    let right_page_count = right_pages.len();
    let max_pages = left_page_count.max(right_page_count);

    let mut pages = Vec::with_capacity(max_pages);
    let mut changed_pages = 0usize;

    for page_index in 0..max_pages {
        match (left_pages.get(page_index), right_pages.get(page_index)) {
            (Some(lp), Some(rp)) => {
                let (removed_lines, added_lines, word_diffs) =
                    diff_line_slices(&lp.lines, &rp.lines);
                let identical = removed_lines.is_empty() && added_lines.is_empty();
                let status = if identical { "identical" } else { "modified" };
                if !identical {
                    changed_pages += 1;
                }
                pages.push(PageDiffSummary {
                    page_index,
                    status: status.to_string(),
                    added_lines,
                    removed_lines,
                    word_diffs,
                });
            }
            (None, Some(rp)) => {
                changed_pages += 1;
                pages.push(PageDiffSummary {
                    page_index,
                    status: "added".to_string(),
                    added_lines: rp.lines.clone(),
                    removed_lines: Vec::new(),
                    word_diffs: Vec::new(),
                });
            }
            (Some(lp), None) => {
                changed_pages += 1;
                pages.push(PageDiffSummary {
                    page_index,
                    status: "removed".to_string(),
                    added_lines: Vec::new(),
                    removed_lines: lp.lines.clone(),
                    word_diffs: Vec::new(),
                });
            }
            (None, None) => {}
        }
    }

    Ok(DiffResult {
        left_page_count,
        right_page_count,
        changed_pages,
        pages,
    })
}

fn diff_line_slices(
    left: &[String],
    right: &[String],
) -> (Vec<String>, Vec<String>, Vec<Vec<WordDiffToken>>) {
    // Fast common prefix/suffix trim
    let mut prefix = 0;
    while prefix < left.len() && prefix < right.len() && left[prefix] == right[prefix] {
        prefix += 1;
    }

    let mut suffix = 0;
    while suffix < left.len().saturating_sub(prefix)
        && suffix < right.len().saturating_sub(prefix)
        && left[left.len() - 1 - suffix] == right[right.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let l_mid = &left[prefix..left.len() - suffix];
    let r_mid = &right[prefix..right.len() - suffix];

    if l_mid.is_empty() && r_mid.is_empty() {
        return (Vec::new(), Vec::new(), Vec::new());
    }

    let mut removed = Vec::new();
    let mut added = Vec::new();

    // Fall back to direct delta if DP matrix would be huge
    if l_mid.len() * r_mid.len() > 250_000 {
        removed.extend(l_mid.iter().cloned());
        added.extend(r_mid.iter().cloned());
    } else {
        let lcs = compute_lcs_table(l_mid, r_mid);
        let (mut i, mut j) = (l_mid.len(), r_mid.len());
        let mut rev_removed = Vec::new();
        let mut rev_added = Vec::new();

        while i > 0 || j > 0 {
            if i > 0 && j > 0 && l_mid[i - 1] == r_mid[j - 1] {
                i -= 1;
                j -= 1;
            } else if j > 0 && (i == 0 || lcs[i][j - 1] >= lcs[i - 1][j]) {
                rev_added.push(r_mid[j - 1].clone());
                j -= 1;
            } else {
                rev_removed.push(l_mid[i - 1].clone());
                i -= 1;
            }
        }
        rev_removed.reverse();
        rev_added.reverse();
        removed = rev_removed;
        added = rev_added;
    }

    // Build word-level diffs for paired changed lines
    let pair_count = removed.len().min(added.len()).min(50);
    let mut word_diffs = Vec::with_capacity(pair_count);
    for idx in 0..pair_count {
        word_diffs.push(diff_words(&removed[idx], &added[idx]));
    }

    (removed, added, word_diffs)
}

fn diff_words(left_line: &str, right_line: &str) -> Vec<WordDiffToken> {
    let l_words: Vec<String> = left_line.split_whitespace().map(|s| s.to_string()).collect();
    let r_words: Vec<String> = right_line.split_whitespace().map(|s| s.to_string()).collect();
    if l_words.len() * r_words.len() > 10_000 {
        let mut tokens = Vec::with_capacity(l_words.len() + r_words.len());
        for w in l_words {
            tokens.push(WordDiffToken {
                tag: "removed".to_string(),
                text: w,
            });
        }
        for w in r_words {
            tokens.push(WordDiffToken {
                tag: "added".to_string(),
                text: w,
            });
        }
        return tokens;
    }

    let lcs = compute_lcs_table(&l_words, &r_words);
    let (mut i, mut j) = (l_words.len(), r_words.len());
    let mut rev_tokens = Vec::new();

    while i > 0 || j > 0 {
        if i > 0 && j > 0 && l_words[i - 1] == r_words[j - 1] {
            rev_tokens.push(WordDiffToken {
                tag: "equal".to_string(),
                text: l_words[i - 1].clone(),
            });
            i -= 1;
            j -= 1;
        } else if j > 0 && (i == 0 || lcs[i][j - 1] >= lcs[i - 1][j]) {
            rev_tokens.push(WordDiffToken {
                tag: "added".to_string(),
                text: r_words[j - 1].clone(),
            });
            j -= 1;
        } else {
            rev_tokens.push(WordDiffToken {
                tag: "removed".to_string(),
                text: l_words[i - 1].clone(),
            });
            i -= 1;
        }
    }

    rev_tokens.reverse();
    rev_tokens
}

fn compute_lcs_table(a: &[String], b: &[String]) -> Vec<Vec<usize>> {
    let m = a.len();
    let n = b.len();
    let mut dp = vec![vec![0usize; n + 1]; m + 1];
    for i in 1..=m {
        for j in 1..=n {
            dp[i][j] = if a[i - 1] == b[j - 1] {
                dp[i - 1][j - 1] + 1
            } else {
                dp[i - 1][j].max(dp[i][j - 1])
            };
        }
    }
    dp
}
