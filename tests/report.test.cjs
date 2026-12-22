/**
 * The weekly attendance report's rules (src/lib/report.ts): which service a
 * check-in belongs to, grade order, absence streaks, file name.
 */
const assert = require('node:assert')
const R = require('../.tmp-test/report.js')

let pass = 0
const t = (name, fn) => { fn(); console.log(`  ok  ${name}`); pass++ }

t('2부 is up to 10:45 (early arrivals too), 3부 from 10:46', () => {
  assert.strictEqual(R.serviceFor('09:12:00'), 'second', 'early arrival')
  assert.strictEqual(R.serviceFor('09:30:00'), 'second')
  assert.strictEqual(R.serviceFor('10:45:59'), 'second', '10:45 is still 2부')
  assert.strictEqual(R.serviceFor('10:46:00'), 'third')
  assert.strictEqual(R.serviceFor('12:59:00'), 'third')
})

t('groups come in school order, Teacher last, names sorted', () => {
  const groups = R.groupByGrade([
    { grade: 'Teacher', korean: '이재은', english: 'Jaeeun Lee' },
    { grade: '2nd', korean: '한가온', english: 'Lydia Han' },
    { grade: 'Kindergarten', korean: '홍지오', english: 'Elliot Hong' },
    { grade: '2nd', korean: '고아라', english: 'Chara Ko' },
    { grade: '2nd', korean: null, english: 'Audrey Sin' },
  ])
  assert.deepStrictEqual(groups.map((g) => g.grade), ['Kindergarten', '2nd', 'Teacher'])
  const second = groups[1]
  assert.strictEqual(second.count, 3)
  // Korean order: Hangul names first, then children with only an English name.
  assert.deepStrictEqual(second.students.map((s) => s.korean ?? s.english), ['고아라', '한가온', 'Audrey Sin'])
})

t('absence streaks count missed service Sundays in a row, ending today', () => {
  const sundays = ['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24']
  const attended = new Map([
    ['came', new Set(['2027-01-24'])],
    ['missedOne', new Set(['2027-01-17'])],
    ['missedTwo', new Set(['2027-01-10'])],
    ['missedAll', new Set()],
  ])
  const students = ['came', 'missedOne', 'missedTwo', 'missedAll'].map((id) => ({ id, registeredOn: '2026-12-21' }))
  const s = R.absenceStreaks({ serviceSundays: sundays, attended, students })
  assert.strictEqual(s.get('came'), 0)
  assert.strictEqual(s.get('missedOne'), 1)
  assert.strictEqual(s.get('missedTwo'), 2)
  assert.strictEqual(s.get('missedAll'), 4)
})

t('Sundays before a child registered do not count against them', () => {
  const s = R.absenceStreaks({
    serviceSundays: ['2027-01-03', '2027-01-10', '2027-01-17'],
    attended: new Map(),
    students: [{ id: 'new', registeredOn: '2027-01-12' }],
  })
  assert.strictEqual(s.get('new'), 1, 'only 1/17 counts')
})

t('a Sunday nobody checked in on is skipped, not an absence', () => {
  // 1/10 had no service (not in serviceSundays): missing 1/3 and 1/17 is two in a row.
  const s = R.absenceStreaks({
    serviceSundays: ['2027-01-03', '2027-01-17'],
    attended: new Map(),
    students: [{ id: 'kid', registeredOn: '2026-12-21' }],
  })
  assert.strictEqual(s.get('kid'), 2)
})

t('names are the Korean name, or the English one when there is no Korean name', () => {
  assert.strictEqual(R.reportName({ korean: '김민준', english: 'Minjun Kim' }), '김민준')
  assert.strictEqual(R.reportName({ korean: null, english: 'Isaac Hur' }), 'Isaac Hur')
  assert.strictEqual(R.reportName({ korean: '  ', english: 'Isaac Hur' }), 'Isaac Hur', 'blank Korean name')
  assert.strictEqual(R.reportName({ korean: '이재은', english: null }), '이재은')
  const [group] = R.groupByGrade([{ grade: '3rd', korean: null, english: 'Isaac Hur' }])
  assert.strictEqual(group.students[0].name, 'Isaac Hur', 'groups carry the written name')
})

t('file name and date label are zero-padded', () => {
  assert.strictEqual(R.koreanDate('2027-01-03'), '2027년 01월 03일')
  assert.strictEqual(R.reportFileName('2026-12-27'), 'Bethel Starlight 출석현황_2026년 12월 27일')
})

console.log(`\n${pass} checks passed`)
