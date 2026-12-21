'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useApp } from '@/components/app-context'
import Avatar, { displayName } from '@/components/Avatar'
import { AlertIcon, ArrowLeftIcon, CheckIcon, ChevronDownIcon } from '@/components/icons'
import { splitEnglishName } from '@/lib/names'

const HANGUL = /[ㄱ-ㆎ가-힣]/

type Lang = 'ko' | 'en'

/**
 * Every word on this screen, in both languages. Parents often fill this in
 * themselves, and not all of them read Korean — so this one screen has a
 * 한국어 | English switch. It starts in Korean every time it opens.
 */
const TEXT = {
  ko: {
    title: '새 학생 등록',
    basics: '기본 정보',
    koreanName: '한글 이름',
    firstName: '영어 이름 (First name)',
    lastName: '영어 성 (Last name)',
    grade: '학년',
    gender: '성별',
    male: '남 / Male',
    female: '여 / Female',
    birthdate: '생년월일',
    nameHint: '한글 이름과 영어 이름 중 최소 하나는 입력해 주세요. 영어 이름만 있는 학생도 등록할 수 있습니다.',
    showMore: '추가 정보 입력 (보호자, 알러지 등)',
    showLess: '추가 정보 접기',
    guardian: '보호자 정보',
    guardianName: '보호자 이름',
    guardianPhone: '보호자 전화',
    guardianPhoneAlt: '추가 연락처',
    health: '건강 / 기타',
    allergies: '알러지',
    allergiesExample: '땅콩, 유제품',
    medicalNotes: '의료 메모',
    notes: '기타 메모',
    back: 'Go back',
    saving: '저장 중…',
    submit: '등록 완료',
    failed: '등록에 실패했습니다.',
    doneBig: '등록 완료!',
    doneSmall: '새 친구가 명단에 추가되었어요',
    checkInNow: '바로 체크인',
    home: '처음 화면으로',
  },
  en: {
    title: 'New student',
    basics: 'Basic information',
    koreanName: 'Korean name (한글 이름)',
    firstName: 'First name',
    lastName: 'Last name',
    grade: 'Grade',
    gender: 'Gender',
    male: 'Male',
    female: 'Female',
    birthdate: 'Date of birth',
    nameHint: 'Please enter a Korean name or an English name (at least one). A child with only an English name is fine.',
    showMore: 'More details (guardian, allergies…)',
    showLess: 'Hide details',
    guardian: 'Parent / guardian',
    guardianName: 'Guardian name',
    guardianPhone: 'Guardian phone',
    guardianPhoneAlt: 'Other contact',
    health: 'Health / other',
    allergies: 'Allergies',
    allergiesExample: 'Peanuts, dairy',
    medicalNotes: 'Medical notes',
    notes: 'Other notes',
    back: 'Go back',
    saving: 'Saving…',
    submit: 'Register',
    failed: 'Registration failed.',
    doneBig: 'All set!',
    doneSmall: 'Welcome! Your child is now on our list',
    checkInNow: 'Check in now',
    home: 'Back to start',
  },
} satisfies Record<Lang, Record<string, string>>

/** The server answers in Korean; these are the messages a parent can meet. */
const SERVER_ERRORS_EN: Record<string, string> = {
  '한글 이름 또는 영어 이름 중 하나는 필요합니다.': 'Please enter a Korean name or an English name.',
  '학년을 선택해 주세요.': 'Please choose a grade.',
  '등록에 실패했습니다. 다시 시도해 주세요.': 'Registration failed. Please try again.',
}

interface FormState {
  koreanName: string
  englishFirstName: string
  englishLastName: string
  grade: string
  gender: string
  birthdate: string
  guardianName: string
  guardianPhone: string
  guardianPhoneAlt: string
  allergies: string
  medicalNotes: string
  notes: string
}

const EMPTY: FormState = {
  koreanName: '',
  englishFirstName: '',
  englishLastName: '',
  grade: '',
  gender: '',
  birthdate: '',
  guardianName: '',
  guardianPhone: '',
  guardianPhoneAlt: '',
  allergies: '',
  medicalNotes: '',
  notes: '',
}

/**
 * New student registration. Planning Center models a household; we model a
 * single person, so this is one flat form with the extras folded away.
 *
 * The Suspense wrapper is required because the form reads `?name=` to carry
 * over whatever was typed into the search box.
 */
export default function NewStudentScreen() {
  return (
    <Suspense
      fallback={
        <div className="stack">
          <div className="card">
            <div className="emptyState">불러오는 중…</div>
          </div>
        </div>
      }
    >
      <NewStudentForm />
    </Suspense>
  )
}

function NewStudentForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { grades } = useApp()

  const [lang, setLang] = useState<Lang>('ko')
  const t = TEXT[lang]
  const [form, setForm] = useState<FormState>(EMPTY)
  const [showMore, setShowMore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ id: string; korean: string | null; english: string | null } | null>(
    null
  )

  // Carry over whatever the volunteer typed into the search box.
  useEffect(() => {
    const prefill = searchParams.get('name')?.trim()
    if (!prefill) return
    if (HANGUL.test(prefill)) {
      setForm((f) => ({ ...f, koreanName: prefill }))
    } else {
      // "Minjun Kim" typed into the search box → First: Minjun, Last: Kim.
      const [first, last] = splitEnglishName(prefill)
      setForm((f) => ({ ...f, englishFirstName: first, englishLastName: last ?? '' }))
    }
  }, [searchParams])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const canSave = useMemo(
    () =>
      (form.koreanName.trim() !== '' ||
        form.englishFirstName.trim() !== '' ||
        form.englishLastName.trim() !== '') &&
      form.grade.trim() !== '' &&
      !saving,
    [form.koreanName, form.englishFirstName, form.englishLastName, form.grade, saving]
  )

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? TEXT.ko.failed)
      setSaved({
        id: data.student.id,
        korean: data.student.korean_name,
        english: data.student.english_name,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : TEXT.ko.failed)
    } finally {
      setSaving(false)
    }
  }

  // --- success -----------------------------------------------------------
  useEffect(() => {
    if (!saved) return
    const id = setTimeout(() => router.push('/'), 3500)
    return () => clearTimeout(id)
  }, [saved, router])

  if (saved) {
    return (
      <div className="confirm">
        <p className="confirmBig">{t.doneBig}</p>
        <p className="confirmSmall">{t.doneSmall}</p>

        <div className="confirmNames">
          <div className="confirmCard">
            <Avatar korean={saved.korean} english={saved.english} size="lg" />
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: 28, fontWeight: 700 }}>
                {displayName(saved.korean, saved.english)}
              </div>
              <div style={{ fontSize: 16, opacity: 0.9 }}>{form.grade}</div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 26, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            type="button"
            className="btn btnLarge"
            onClick={() => router.push(`/checkin/${saved.id}`)}
          >
            {t.checkInNow}
          </button>
          <button type="button" className="btn btnLarge" onClick={() => router.push('/')}>
            {t.home}
          </button>
        </div>

        <div className="progressTrack" aria-hidden="true">
          <div className="progressBar" style={{ animationDuration: '3.5s' }} />
        </div>
      </div>
    )
  }

  // --- form --------------------------------------------------------------
  return (
    <div className="stack">
      <div className="card">
        <div className="cardHeader">
          <span>{t.title}</span>
          <div className="langToggle" role="group" aria-label="Language">
            <button type="button" aria-pressed={lang === 'ko'} onClick={() => setLang('ko')}>
              한국어
            </button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
              English
            </button>
          </div>
        </div>

        <div className="cardBody">
          {error && (
            <div className="banner bannerError" style={{ marginBottom: 16 }} role="alert">
              <AlertIcon size={18} />
              <span>{lang === 'en' ? (SERVER_ERRORS_EN[error] ?? error) : error}</span>
            </div>
          )}

          <h2 className="sectionTitle">{t.basics}</h2>

          <div className="fieldGrid">
            <div className="field">
              <label htmlFor="koreanName">{t.koreanName}</label>
              <input
                id="koreanName"
                value={form.koreanName}
                onChange={(event) => set('koreanName', event.target.value)}
                autoComplete="off"
              />
            </div>

            <div className="field">
              <label htmlFor="englishFirstName">{t.firstName}</label>
              <input
                id="englishFirstName"
                value={form.englishFirstName}
                onChange={(event) => set('englishFirstName', event.target.value)}
                autoComplete="off"
                autoCapitalize="words"
              />
            </div>

            <div className="field">
              <label htmlFor="englishLastName">{t.lastName}</label>
              <input
                id="englishLastName"
                value={form.englishLastName}
                onChange={(event) => set('englishLastName', event.target.value)}
                autoComplete="off"
                autoCapitalize="words"
              />
            </div>

            <div className="field">
              <label htmlFor="grade">
                {t.grade}<span className="required">*</span>
              </label>
              <select
                id="grade"
                value={form.grade}
                onChange={(event) => set('grade', event.target.value)}
              >
                <option value="">--</option>
                {grades.map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="gender">{t.gender}</label>
              <select
                id="gender"
                value={form.gender}
                onChange={(event) => set('gender', event.target.value)}
              >
                <option value="">--</option>
                <option value="male">{t.male}</option>
                <option value="female">{t.female}</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="birthdate">{t.birthdate}</label>
              <input
                id="birthdate"
                type="date"
                value={form.birthdate}
                onChange={(event) => set('birthdate', event.target.value)}
              />
            </div>
          </div>

          <p className="fieldHint" style={{ marginTop: 10 }}>
            {t.nameHint}
          </p>

          <button
            type="button"
            className="disclosure"
            onClick={() => setShowMore((v) => !v)}
            aria-expanded={showMore}
          >
            <ChevronDownIcon
              size={16}
              style={{ transform: showMore ? 'rotate(0deg)' : 'rotate(-90deg)' }}
            />
            {showMore ? t.showLess : t.showMore}
          </button>

          {showMore && (
            <>
              <h2 className="sectionTitle">{t.guardian}</h2>
              <div className="fieldGrid">
                <div className="field">
                  <label htmlFor="guardianName">{t.guardianName}</label>
                  <input
                    id="guardianName"
                    value={form.guardianName}
                    onChange={(event) => set('guardianName', event.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label htmlFor="guardianPhone">{t.guardianPhone}</label>
                  <input
                    id="guardianPhone"
                    type="tel"
                    inputMode="tel"
                    value={form.guardianPhone}
                    onChange={(event) => set('guardianPhone', event.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label htmlFor="guardianPhoneAlt">{t.guardianPhoneAlt}</label>
                  <input
                    id="guardianPhoneAlt"
                    type="tel"
                    inputMode="tel"
                    value={form.guardianPhoneAlt}
                    onChange={(event) => set('guardianPhoneAlt', event.target.value)}
                    autoComplete="off"
                  />
                </div>
              </div>

              <h2 className="sectionTitle" style={{ marginTop: 22 }}>
                {t.health}
              </h2>
              <div className="fieldGrid">
                <div className="field">
                  <label htmlFor="allergies">{t.allergies}</label>
                  <input
                    id="allergies"
                    value={form.allergies}
                    onChange={(event) => set('allergies', event.target.value)}
                    placeholder={t.allergiesExample}
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="field" style={{ marginTop: 14 }}>
                <label htmlFor="medicalNotes">{t.medicalNotes}</label>
                <textarea
                  id="medicalNotes"
                  value={form.medicalNotes}
                  onChange={(event) => set('medicalNotes', event.target.value)}
                />
              </div>

              <div className="field" style={{ marginTop: 14 }}>
                <label htmlFor="notes">{t.notes}</label>
                <textarea
                  id="notes"
                  value={form.notes}
                  onChange={(event) => set('notes', event.target.value)}
                />
              </div>
            </>
          )}
        </div>

        <div className="cardFooter">
          <button type="button" className="btn" onClick={() => router.back()}>
            <ArrowLeftIcon size={16} />
            {t.back}
          </button>
          <button
            type="button"
            className="btn btnPrimary btnLarge"
            disabled={!canSave}
            onClick={() => void save()}
          >
            {saving ? (
              <>
                <span className="spinner" /> {t.saving}
              </>
            ) : (
              <>
                <CheckIcon size={16} /> {t.submit}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
