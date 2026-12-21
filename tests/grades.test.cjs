/**
 * 학년 승급: which grade comes next (src/lib/grades.ts).
 *
 * The order comes from the grade names, not from the order of the grade list
 * in Settings — the church's real list reads "1st … 6th, Kindergarten", and
 * following it would send 6th graders to Kindergarten.
 *
 * Elementary ends with 5th grade: 5th graders (and anyone above) graduate.
 */
const assert = require('node:assert')
const { gradeRank, promotionPlan } = require('../.tmp-test/grades.js')

let pass = 0
const t = (name, fn) => { fn(); console.log(`  ok  ${name}`); pass++ }
const plan = (list, students) =>
  Object.fromEntries(promotionPlan(list, students).map((s) => [s.from, s.to]))

t('grade names are read in school order', () => {
  assert.strictEqual(gradeRank('Pre-K'), -1)
  for (const k of ['K', 'k', 'Kinder', 'Kindergarten', 'KG', '유치부']) assert.strictEqual(gradeRank(k), 0, k)
  assert.strictEqual(gradeRank('1st'), 1)
  assert.strictEqual(gradeRank('2nd'), 2)
  assert.strictEqual(gradeRank('3학년'), 3)
  assert.strictEqual(gradeRank('Grade 6'), 6)
  assert.strictEqual(gradeRank('Teacher'), null)
  assert.strictEqual(gradeRank('Kids'), null, 'not every word starting with K is Kindergarten')
  for (const g of ['1', '1st grade', 'Grade 1', 'grade1', '1학년', '초1', '초등 1학년']) assert.strictEqual(gradeRank(g), 1, g)
  for (const g of ['Teacher a3k9x', 'Room 12', 'Class 2B', '2024']) assert.strictEqual(gradeRank(g), null, `${g}: a digit alone is not a grade`)
})

t('the real list (Kindergarten last, 6th on it): Kinder → 1st … 4th → 5th, 5th and 6th graduate', () => {
  const list = ['1st', '2nd', '3rd', '4th', '5th', '6th', 'Kindergarten']
  assert.deepStrictEqual(plan(list, ['Kindergarten', '1st', '4th', '5th', '6th']), {
    Kindergarten: '1st',
    '1st': '2nd',
    '4th': '5th',
    '5th': null,
    '6th': null,
  })
})

t('a graduate is never promoted again', () => {
  const { GRADUATED } = require('../.tmp-test/grades.js')
  assert.strictEqual(GRADUATED, '졸업')
  assert.strictEqual(gradeRank(GRADUATED), null)
  assert.deepStrictEqual(promotionPlan(['K', '1st', '2nd', '3rd', '4th', '5th'], [GRADUATED]), [])
})

t('a student saved as "K" moves up although the list says "Kindergarten"', () => {
  const list = ['1st', '2nd', '3rd', '4th', '5th', '6th', 'Kindergarten']
  assert.strictEqual(plan(list, ['K']).K, '1st')
})

t('the default list (K … 5th)', () => {
  const list = ['K', '1st', '2nd', '3rd', '4th', '5th']
  assert.deepStrictEqual(plan(list, ['K', '3rd', '5th']), { K: '1st', '3rd': '4th', '5th': null })
})

t('a grade it cannot place, or with no next grade on the list, is left alone', () => {
  const list = ['K', '1st', '2nd']
  const steps = plan(list, ['Teacher', '2nd', '7th'])
  assert.ok(!('Teacher' in steps))
  assert.ok(!('2nd' in steps), 'no 3rd on this list')
  assert.strictEqual(steps['7th'], null, 'above 5th: graduates')
})

t('a gap in the list skips to the next grade on it', () => {
  assert.strictEqual(plan(['K', '1st', '3rd'], ['1st'])['1st'], '3rd')
  assert.strictEqual(plan(['K', '1st'], ['Pre-K'])['Pre-K'], 'K')
})

t('a list with nothing to move up to plans nothing for the younger grades', () => {
  assert.deepStrictEqual(promotionPlan(['Kids'], ['Kids']), [])
  assert.deepStrictEqual(promotionPlan(['K'], ['K']), [])
})

console.log(`\n${pass} checks passed`)
