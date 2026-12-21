/**
 * Which grade comes after which, for 학년 승급.
 *
 * The order is read from the grade *names*, never from the order of the grade
 * list in Settings: that list is edited by hand and may well read
 * "1st … 6th, Kindergarten" — following it would send 6th graders to
 * Kindergarten. Names also vary ("K", "Kinder", "Kindergarten", "1학년",
 * "Grade 1"), and students registered under an older name ("K" when the list
 * now says "Kindergarten") must still move up.
 *
 * Starlight is the elementary ministry, and in the US elementary school ends
 * with 5th grade: 5th graders graduate rather than move to 6th, even if 6th
 * is on the grade list, and a child already in 6th or above graduates too.
 */

/** The last grade of the elementary ministry: after it, children graduate. */
export const LAST_GRADE_RANK = 5

/** What a graduate's grade reads afterwards, on the roster and everywhere. */
export const GRADUATED = '졸업'

/** Pre-K -1, Kindergarten 0, 1st 1 … ; null for a name we cannot place. */
export function gradeRank(grade: string): number | null {
  const g = grade.trim().toLowerCase().replace(/[\s.]+/g, ' ')
  if (/^(pre ?-?k|pk|tk|preschool|pre ?school|nursery|유아|영아)/.test(g)) return -1
  if (/^(k|kg|kinder|kindergarten|kindy)$/.test(g) || g.startsWith('유치')) return 0
  // Only the usual ways of writing a grade — "3rd", "3", "3rd grade",
  // "grade 3", "3학년", "초3" — never any name that merely contains a digit.
  const number =
    g.match(/^(\d{1,2})(st|nd|rd|th)?( grade)?$/) ??
    g.match(/^grade ?(\d{1,2})$/) ??
    g.match(/^(?:초등?|초)? ?(\d{1,2}) ?학년$/) ??
    g.match(/^초(\d{1,2})$/)
  if (number) {
    const n = Number(number[1])
    if (n >= 1 && n <= 12) return n
  }
  return null
}

export interface PromotionStep {
  from: string
  /** The grade they move to; null = they graduate (grade becomes "졸업"). */
  to: string | null
}

/**
 * For each grade students are in now, where they go. A grade is promoted to
 * the grade-list entry with the next higher rank, up to 5th; 5th and above
 * graduate. Grades we cannot place ("졸업", "Teacher"), and grades with no
 * next grade on the list, are not in the plan and are left alone.
 */
export function promotionPlan(gradeList: string[], studentGrades: string[]): PromotionStep[] {
  const ranked = gradeList
    .map((grade, index) => ({ grade, index, rank: gradeRank(grade) }))
    .filter(
      (g): g is { grade: string; index: number; rank: number } =>
        g.rank !== null && g.rank <= LAST_GRADE_RANK
    )
    .sort((a, b) => a.rank - b.rank || a.index - b.index)

  const steps: PromotionStep[] = []
  for (const from of [...new Set(studentGrades)]) {
    const rank = gradeRank(from)
    if (rank === null) continue
    if (rank >= LAST_GRADE_RANK) {
      steps.push({ from, to: null })
      continue
    }
    const next = ranked.find((g) => g.rank > rank)
    if (next) steps.push({ from, to: next.grade })
  }
  return steps.sort((a, b) => (gradeRank(a.from) ?? 0) - (gradeRank(b.from) ?? 0))
}
