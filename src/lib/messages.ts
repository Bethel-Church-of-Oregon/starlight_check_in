/**
 * Cheerful confirmation lines: the big line in English, the small line under
 * it in Korean — the kids read whichever one they know.
 */
export const CHECK_IN_MESSAGES = [
  { big: 'Here we go!', small: '오늘도 반가워요' },
  { big: "You're all set!", small: '이름표 나오는 중이에요' },
  { big: 'Ready to go!', small: '오늘도 좋은 하루 보내요' },
  { big: 'Awesome!', small: '잘 왔어요' },
  { big: 'Boom! Checked in', small: '체크인 완료!' },
  { big: 'Welcome!', small: '반가워요!' },
  { big: "Let's go!", small: '즐거운 시간 보내요' },
  { big: 'High five! 🖐️', small: '이름표 챙겨가세요' },
  { big: 'You shine today ⭐', small: '오늘도 반짝반짝 빛나요' },
  { big: 'All checked in!', small: '예배 시간에 만나요' },
  { big: 'Woohoo! 🎉', small: '좋은 하루 보내요' },
  { big: 'Nice to see you!', small: '오늘 함께해요' },
]

export function randomCheckInMessage() {
  return CHECK_IN_MESSAGES[Math.floor(Math.random() * CHECK_IN_MESSAGES.length)]
}
