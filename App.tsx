import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { createPortal } from 'react-dom'
import { verifyGoogleCredential } from './google-auth'

type HydrationReminderPlugin = {
  checkNotificationPermission: () => Promise<{ granted: boolean; enabled: boolean }>
  requestNotificationPermission: () => Promise<{ granted: boolean; enabled: boolean }>
  configure: (settings: { enabled: boolean; interval: number; start: string; end: string; lastReminderAt: number }) => Promise<{ enabled: boolean; interval: number }>
}

const HydrationReminder = registerPlugin<HydrationReminderPlugin>('HydrationReminder')

type GoogleAuthPlugin = {
  signIn: (options: { serverClientId: string; nonce: string }) => Promise<{ credential: string }>
  signOut: () => Promise<void>
}

const NativeGoogleAuth = registerPlugin<GoogleAuthPlugin>('GoogleAuth')

// Google OAuth client IDs are public application identifiers, not client secrets.
// Keep the known production client available to static GitHub Pages and Android builds.
const DEFAULT_GOOGLE_CLIENT_ID = '914665042649-ri99af1gonhs0frhr987umko2pfj761l.apps.googleusercontent.com'

const QUENCH_ANDROID_CLIENT_ID = '914665042649-nkeup1footoha664n1eorfsr1tkufmtq.apps.googleusercontent.com'

type Screen = 'home' | 'intake' | 'reminders' | 'history' | 'settings'
type Entry = { id: string; amount: number; time: string }
type DayLog = { total: number; entries: Entry[] }
type Profile = { name: string; goal: number; age: number; sex: string; weight: number; activity: string }
type ReminderHoursPreset = 'anytime' | 'daytime' | 'custom'
type ReminderSettings = { enabled: boolean; interval: number; start: string; end: string; hoursPreset: ReminderHoursPreset }
type ReminderSound = 'off' | 'chime' | 'waterdrop' | 'bell'
type QuickAmounts = number[]
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type GoogleAccount = { name: string; email: string; picture?: string }
type GoogleCredentialResponse = { credential: string; nonce?: string }

type GoogleIdentityApi = {
  initialize: (options: { client_id: string; nonce: string; callback: (response: GoogleCredentialResponse) => void }) => void
  renderButton: (element: HTMLElement, options: { theme: 'outline'; size: 'large'; text: 'signin_with'; shape: 'pill'; width: number }) => void
  disableAutoSelect: () => void
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentityApi } }
  }
}

const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const formatTime = (date: Date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const defaultProfile: Profile = { name: '', goal: 2000, age: 0, sex: '', weight: 0, activity: '' }
const defaultQuickAmounts = [150, 250, 350, 500]
const reminderSounds: { value: ReminderSound; label: string }[] = [
  { value: 'off', label: 'No sound' },
  { value: 'chime', label: 'Gentle chime' },
  { value: 'waterdrop', label: 'Water drop' },
  { value: 'bell', label: 'Soft bell' },
]

function readStored<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : fallback
  } catch {
    return fallback
  }
}

function getNoticeTone(message: string): 'success' | 'warning' | 'error' {
  const normalized = message.toLowerCase()
  if (['could not', 'failed', 'failure', 'error'].some((phrase) => normalized.includes(phrase))) return 'error'
  if (['not available', 'not supported', 'blocked', 'allow notifications', 'allow audio'].some((phrase) => normalized.includes(phrase))) return 'warning'
  return 'success'
}

function writeStored(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch (error) {
    console.warn(`Quench could not save \"${key}\" to this device.`, error)
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeProfile(value: unknown): Profile {
  if (!isRecord(value)) return defaultProfile
  const goal = Number(value.goal)
  const age = Number(value.age)
  const weight = Number(value.weight)
  return {
    name: typeof value.name === 'string' ? value.name.slice(0, 80) : '',
    goal: Number.isFinite(goal) ? Math.max(250, Math.min(Math.round(goal), 20000)) : defaultProfile.goal,
    age: Number.isFinite(age) && age >= 1 && age <= 120 ? Math.round(age) : 0,
    sex: typeof value.sex === 'string' && ['female', 'male', 'other'].includes(value.sex) ? value.sex : '',
    weight: Number.isFinite(weight) && weight >= 1 && weight <= 500 ? weight : 0,
    activity: typeof value.activity === 'string' && ['low', 'moderate', 'high'].includes(value.activity) ? value.activity : '',
  }
}

function normalizeLogs(value: unknown): Record<string, DayLog> {
  if (!isRecord(value)) return {}
  const normalized: Record<string, DayLog> = {}
  for (const [date, rawDay] of Object.entries(value)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRecord(rawDay) || !Array.isArray(rawDay.entries)) continue
    const entries = rawDay.entries.filter((entry): entry is Entry =>
      isRecord(entry) && typeof entry.id === 'string' && entry.id.length > 0
      && typeof entry.amount === 'number' && Number.isFinite(entry.amount) && entry.amount > 0 && typeof entry.time === 'string',
    ).map((entry) => ({ id: entry.id, amount: Number(entry.amount), time: entry.time.slice(0, 40) }))
    const total = entries.reduce((sum, entry) => sum + entry.amount, 0)
    normalized[date] = { total, entries }
  }
  return normalized
}

function normalizeReminders(value: unknown): ReminderSettings {
  if (!isRecord(value)) return { enabled: false, interval: 60, start: '09:00', end: '21:00', hoursPreset: 'custom' }
  const interval = Number(value.interval)
  const validTime = (time: unknown): time is string => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
  return {
    enabled: value.enabled === true,
    interval: Number.isFinite(interval) ? Math.max(15, Math.min(Math.round(interval), 240)) : 60,
    start: validTime(value.start) ? value.start : '09:00',
    end: validTime(value.end) ? value.end : '21:00',
    hoursPreset: isReminderHoursPreset(value.hoursPreset) ? value.hoursPreset : 'custom',
  }
}

function normalizeGoogleAccount(value: unknown): GoogleAccount | null {
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.email !== 'string') return null
  return {
    name: value.name.slice(0, 120), email: value.email.slice(0, 254),
    ...(typeof value.picture === 'string' && /^https:\/\//.test(value.picture) ? { picture: value.picture } : {}),
  }
}



type SelectOption = { value: string; label: string }

function SelectField({
  label,
  value,
  defaultValue,
  options,
  onChange,
  name,
  className = '',
}: {
  label: string
  value?: string
  defaultValue?: string
  options: SelectOption[]
  onChange: (value: string) => void
  name?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [internalValue, setInternalValue] = useState(defaultValue ?? options[0]?.value ?? '')
  const currentValue = value ?? internalValue
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.findIndex((option) => option.value === currentValue)))
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const selected = options.find((option) => option.value === currentValue) ?? options[0]

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    const positionMenu = () => {
      const trigger = triggerRef.current
      const panel = panelRef.current
      if (!trigger || !panel) return
      const rect = trigger.getBoundingClientRect()
      const viewport = window.visualViewport
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportWidth = viewport?.width ?? window.innerWidth
      const viewportHeight = viewport?.height ?? window.innerHeight
      const margin = 8
      const gap = 6
      let bottom = viewportTop + viewportHeight - margin
      const navigation = document.querySelector<HTMLElement>('.mobile-nav')
      if (navigation && getComputedStyle(navigation).display !== 'none') {
        bottom = Math.min(bottom, navigation.getBoundingClientRect().top - margin)
      }
      const top = viewportTop + margin
      if (rect.bottom < top || rect.top > bottom) {
        setOpen(false)
        return
      }
      const width = Math.min(Math.max(rect.width, 180), viewportWidth - margin * 2)
      const left = Math.max(viewportLeft + margin, Math.min(rect.right - width, viewportLeft + viewportWidth - margin - width))
      panel.style.width = `${width}px`
      panel.style.maxHeight = '320px'
      const naturalHeight = Math.min(panel.scrollHeight + 2, 320)
      const below = Math.max(0, bottom - rect.bottom - gap)
      const above = Math.max(0, rect.top - gap - top)
      const opensAbove = below < naturalHeight && above > below
      const available = opensAbove ? above : below
      const height = Math.min(naturalHeight, available)
      panel.style.maxHeight = `${height}px`
      panel.style.left = `${left}px`
      panel.style.top = `${opensAbove ? rect.top - gap - height : rect.bottom + gap}px`
      panel.dataset.placement = opensAbove ? 'above' : 'below'
      panel.style.visibility = 'visible'
    }
    const handleScroll = (event: Event) => {
      if (event.target !== panelRef.current) positionMenu()
    }
    positionMenu()
    window.addEventListener('resize', positionMenu)
    window.addEventListener('scroll', handleScroll, true)
    window.visualViewport?.addEventListener('resize', positionMenu)
    window.visualViewport?.addEventListener('scroll', positionMenu)
    return () => {
      window.removeEventListener('resize', positionMenu)
      window.removeEventListener('scroll', handleScroll, true)
      window.visualViewport?.removeEventListener('resize', positionMenu)
      window.visualViewport?.removeEventListener('scroll', positionMenu)
    }
  }, [open, options.length])

  useEffect(() => {
    if (!open || !panelRef.current) return
    const panel = panelRef.current
    const active = panel.querySelector<HTMLElement>('.is-active')
    if (!active) return
    if (active.offsetTop < panel.scrollTop) panel.scrollTop = active.offsetTop
    if (active.offsetTop + active.offsetHeight > panel.scrollTop + panel.clientHeight) {
      panel.scrollTop = active.offsetTop + active.offsetHeight - panel.clientHeight
    }
  }, [open, activeIndex])

  const choose = (option: SelectOption) => {
    if (value === undefined) setInternalValue(option.value)
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Tab' && open) {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setActiveIndex(Math.max(0, options.findIndex((option) => option.value === currentValue)))
        setOpen(true)
      } else {
        setActiveIndex((current) => event.key === 'ArrowDown'
          ? (current + 1) % options.length
          : (current - 1 + options.length) % options.length)
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveIndex(options.length - 1)
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      choose(options[activeIndex])
    }
  }

  return <div className={`quench-select ${className}`} ref={rootRef}>
    {name && <input type="hidden" name={name} value={currentValue} />}
    <button
      ref={triggerRef}
      type="button"
      className="quench-select-trigger"
      role="combobox"
      aria-label={label}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={`${name || label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-options`}
      aria-activedescendant={open ? `${name || label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-option-${activeIndex}` : undefined}
      onClick={() => {
        if (!open) setActiveIndex(Math.max(0, options.findIndex((option) => option.value === currentValue)))
        setOpen((current) => !current)
      }}
      onKeyDown={handleKeyDown}
    >
      <span>{selected?.label ?? 'Choose an option'}</span>
      <svg className={`quench-select-chevron ${open ? 'is-open' : ''}`} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && createPortal(
      <div ref={panelRef} className="quench-select-panel" role="listbox" id={`${name || label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-options`} aria-label={label} style={{ visibility: 'hidden' }}>
        {options.map((option, index) => <button
          key={option.value}
          type="button"
          tabIndex={-1}
          role="option"
          id={`${name || label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-option-${index}`}
          aria-selected={option.value === currentValue}
          className={`quench-select-option ${option.value === currentValue ? 'is-selected' : ''} ${index === activeIndex ? 'is-active' : ''}`}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => choose(option)}
        >
          <span>{option.label}</span>
          {option.value === currentValue && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>}
        </button>)}
      </div>, document.body
    )}
  </div>
}

function isReminderHoursPreset(value: unknown): value is ReminderHoursPreset {
  return value === 'anytime' || value === 'daytime' || value === 'custom'
}

function App() {
  const [profile, setProfile] = useState<Profile>(() => normalizeProfile(readStored('droplet-profile', defaultProfile)))
  const [googleAccount, setGoogleAccount] = useState<GoogleAccount | null>(() => normalizeGoogleAccount(readStored('droplet-google-account', null)))
  const [logs, setLogs] = useState<Record<string, DayLog>>(() => normalizeLogs(readStored('droplet-logs', {})))
  const [reminders, setReminders] = useState<ReminderSettings>(() => normalizeReminders(readStored('droplet-reminders', {})))
  const [reminderSound, setReminderSound] = useState<ReminderSound>(() => {
    const stored = readStored<ReminderSound>('droplet-reminder-sound', 'chime')
    return reminderSounds.some((sound) => sound.value === stored) ? stored : 'chime'
  })
  const [quickAmounts, setQuickAmounts] = useState<QuickAmounts>(() => {
    const stored = readStored<QuickAmounts>('droplet-quick-amounts', defaultQuickAmounts)
    return Array.isArray(stored) && stored.length === 4 && stored.every((amount) => Number.isInteger(amount) && amount >= 1 && amount <= 5000)
      ? stored
      : defaultQuickAmounts
  })
  const [screen, setScreen] = useState<Screen>(() =>
    new URLSearchParams(window.location.search).get('screen') === 'intake' ? 'intake' : 'home',
  )
  const [currentDate, setCurrentDate] = useState(() => new Date())
  const [customAmount, setCustomAmount] = useState('')
  const [notice, setNotice] = useState('')
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    Capacitor.getPlatform() === 'android' ? 'default' : 'Notification' in window ? Notification.permission : 'unsupported',
  )
  const [reminderOpen, setReminderOpen] = useState(false)
  const [reminderAmount, setReminderAmount] = useState('250')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null)
  const [rated, setRated] = useState(false)
  const audioContextRef = useRef<AudioContext | null>(null)
  const reminderOpenRef = useRef(false)
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || DEFAULT_GOOGLE_CLIENT_ID

  useEffect(() => {
    const overlay = drawerOpen
      ? document.querySelector<HTMLElement>('.mobile-drawer')
      : document.querySelector<HTMLElement>('.dialog-backdrop [role="dialog"]')
    if (!overlay || (!drawerOpen && !reminderOpen && !rated)) return

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    const getFocusable = () => Array.from(overlay.querySelectorAll<HTMLElement>(focusableSelector))
      .filter((element) => element.getAttribute('aria-hidden') !== 'true')
    getFocusable()[0]?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (drawerOpen) setDrawerOpen(false)
        else if (reminderOpen) dismissReminder()
        else setRated(false)
        return
      }
      if (event.key !== 'Tab') return
      const elements = getFocusable()
      if (!elements.length) return
      const first = elements[0]
      const last = elements[elements.length - 1]
      if (event.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [drawerOpen, reminderOpen, rated])
  const storedLastReminderAt = readStored<number>('droplet-last-reminder', Date.now())
  const lastReminderAt = useRef(Number.isFinite(storedLastReminderAt) && storedLastReminderAt > 0 ? storedLastReminderAt : Date.now())
  const today = dayKey(currentDate)
  const todayLog = logs[today] ?? { total: 0, entries: [] }
  const remaining = Math.max(profile.goal - todayLog.total, 0)
  const progress = Math.min(Math.round((todayLog.total / Math.max(profile.goal, 1)) * 100), 100)

  useEffect(() => { writeStored('droplet-profile', profile) }, [profile])
  useEffect(() => {
    try {
      if (googleAccount) writeStored('droplet-google-account', googleAccount)
      else window.localStorage.removeItem('droplet-google-account')
    } catch (error) {
      console.warn('Quench could not update the saved Google profile.', error)
    }
  }, [googleAccount])
  useEffect(() => { writeStored('droplet-logs', logs) }, [logs])
  useEffect(() => { writeStored('droplet-reminders', reminders) }, [reminders])
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return
    void HydrationReminder.configure({
      enabled: reminders.enabled,
      interval: reminders.interval,
      start: reminders.start,
      end: reminders.end,
      lastReminderAt: lastReminderAt.current,
    }).catch((error: unknown) => {
      console.error('Quench could not synchronize its Android background reminder schedule.', error)
      setNotice('Android background reminders could not be scheduled. Reopen Quench and try again.')
    })
  }, [reminders])
  useEffect(() => { writeStored('droplet-reminder-sound', reminderSound) }, [reminderSound])
  useEffect(() => {
    const refreshPermission = () => {
      if (Capacitor.getPlatform() === 'android') {
        void HydrationReminder.checkNotificationPermission()
          .then((permission) => setNotificationPermission(permission.enabled ? 'granted' : 'denied'))
          .catch((error: unknown) => console.warn('Quench could not check Android notification permission.', error))
      } else if ('Notification' in window) {
        setNotificationPermission(Notification.permission)
      }
    }
    refreshPermission()
    window.addEventListener('focus', refreshPermission)
    window.addEventListener('pageshow', refreshPermission)
    document.addEventListener('visibilitychange', refreshPermission)
    return () => {
      window.removeEventListener('focus', refreshPermission)
      window.removeEventListener('pageshow', refreshPermission)
      document.removeEventListener('visibilitychange', refreshPermission)
    }
  }, [])
  useEffect(() => { writeStored('droplet-quick-amounts', quickAmounts) }, [quickAmounts])

  useEffect(() => {
    const refreshDate = () => setCurrentDate(new Date())
    const timer = window.setInterval(refreshDate, 30_000)
    window.addEventListener('focus', refreshDate)
    window.addEventListener('pageshow', refreshDate)
    document.addEventListener('visibilitychange', refreshDate)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshDate)
      window.removeEventListener('pageshow', refreshDate)
      document.removeEventListener('visibilitychange', refreshDate)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    reminderOpenRef.current = reminderOpen
  }, [reminderOpen])

  useEffect(() => {
    const unlockAudio = () => {
      if (typeof window.AudioContext === 'undefined') return
      try {
        const context = audioContextRef.current ?? new window.AudioContext()
        audioContextRef.current = context
        if (context.state === 'suspended') {
          void context.resume().catch((error: unknown) => {
            console.error('Reminder sound audio could not be enabled.', error)
          })
        }
      } catch (error) {
        console.error('Reminder sound audio could not be initialized.', error)
      }
    }
    window.addEventListener('pointerdown', unlockAudio)
    window.addEventListener('keydown', unlockAudio)
    return () => {
      window.removeEventListener('pointerdown', unlockAudio)
      window.removeEventListener('keydown', unlockAudio)
    }
  }, [])

  const playReminderSound = () => {
    if (reminderSound === 'off') return
    if (typeof window.AudioContext === 'undefined') {
      setNotice('Reminder sounds are not supported in this browser')
      return
    }

    try {
      const context = audioContextRef.current ?? new window.AudioContext()
      audioContextRef.current = context
      const play = () => {
        const notes = reminderSound === 'waterdrop' ? [880, 659] : reminderSound === 'bell' ? [523, 784, 1047] : [659, 784]
        const waveform: OscillatorType = reminderSound === 'bell' ? 'triangle' : 'sine'
        const duration = reminderSound === 'waterdrop' ? 0.2 : 0.16
        const spacing = duration + 0.08
        const start = context.currentTime

        notes.forEach((frequency, index) => {
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          const noteStart = start + index * spacing
          oscillator.type = waveform
          oscillator.frequency.setValueAtTime(frequency, noteStart)
          if (reminderSound === 'waterdrop') {
            oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.72, noteStart + duration)
          }
          gain.gain.setValueAtTime(0.001, noteStart)
          gain.gain.exponentialRampToValueAtTime(0.12, noteStart + 0.015)
          gain.gain.exponentialRampToValueAtTime(0.001, noteStart + duration)
          oscillator.connect(gain)
          gain.connect(context.destination)
          oscillator.start(noteStart)
          oscillator.stop(noteStart + duration)
        })
      }

      if (context.state === 'suspended') {
        void context.resume().then(play).catch((error: unknown) => {
          console.error('Reminder sound could not be played.', error)
          setNotice('Allow audio in your browser to hear reminder sounds')
        })
      } else {
        play()
      }
    } catch (error) {
      console.error('Reminder sound could not be played.', error)
      setNotice('Reminder sound could not be played')
    }
  }

  const showReminderNotification = async () => {
    if (Capacitor.isNativePlatform()) return
    if (!('Notification' in window) || Notification.permission !== 'granted') return

    try {
      if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && window.isSecureContext) {
        const registration = await navigator.serviceWorker.ready
        if (registration.active) {
          registration.active.postMessage({ type: 'SHOW_HYDRATION_REMINDER' })
          return
        }
      }

      new Notification('A gentle hydration pause', {
        body: 'Take a sip of water. Every glass is a little act of care.',
        icon: new URL(`${import.meta.env.BASE_URL}quench-icon.svg`, window.location.href).href,
        badge: new URL(`${import.meta.env.BASE_URL}quench-icon.svg`, window.location.href).href,
        tag: 'quench-hydration-reminder',
      })
    } catch (error) {
      console.error('The hydration notification could not be displayed.', error)
    }
  }

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as InstallPromptEvent)
    }
    const handleAppInstalled = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`, { updateViaCache: 'none' }).catch((error: unknown) => {
        console.error('The app could not register its offline service worker.', error)
      })
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  useEffect(() => {
    if (!reminders.enabled) return
    const checkReminder = () => {
      const now = new Date()
      const current = now.getHours() * 60 + now.getMinutes()
      const [startHour, startMinute] = reminders.start.split(':').map(Number)
      const [endHour, endMinute] = reminders.end.split(':').map(Number)
      const start = startHour * 60 + startMinute
      const end = endHour * 60 + endMinute
      const inActiveHours = start <= end ? current >= start && current <= end : current >= start || current <= end
      if (!inActiveHours) return
      if (Date.now() - lastReminderAt.current < reminders.interval * 60_000) return
      if (reminderOpenRef.current) return
      lastReminderAt.current = Date.now()
      try { window.localStorage.setItem('droplet-last-reminder', String(lastReminderAt.current)) } catch (error) {
        console.warn('Quench could not persist the reminder timestamp.', error)
      }
      if (Capacitor.getPlatform() === 'android') {
        void HydrationReminder.configure({
          enabled: reminders.enabled,
          interval: reminders.interval,
          start: reminders.start,
          end: reminders.end,
          lastReminderAt: lastReminderAt.current,
        }).catch((error: unknown) => console.warn('Could not synchronize the last reminder with Android.', error))
      }
      reminderOpenRef.current = true
      playReminderSound()
      setReminderOpen(true)
      void showReminderNotification()
    }

    checkReminder()
    const timer = window.setInterval(checkReminder, 10_000)
    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') checkReminder()
    }
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.addEventListener('focus', checkWhenVisible)
    window.addEventListener('pageshow', checkWhenVisible)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', checkWhenVisible)
      window.removeEventListener('focus', checkWhenVisible)
      window.removeEventListener('pageshow', checkWhenVisible)
    }
  }, [reminders, reminderSound])

  const addWater = (amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return
    const now = new Date()
    const entry: Entry = { id: `${now.getTime()}-${Math.random()}`, amount, time: formatTime(now) }
    setLogs((previous) => {
      const day = previous[today] ?? { total: 0, entries: [] }
      return { ...previous, [today]: { total: day.total + amount, entries: [entry, ...day.entries] } }
    })
    setNotice(`${amount} ml added to today's total`)
    setCustomAmount('')
  }

  const updateWaterEntry = (id: string, amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return
    setLogs((previous) => {
      const day = previous[today] ?? { total: 0, entries: [] }
      const entry = day.entries.find((item) => item.id === id)
      if (!entry) return previous
      return {
        ...previous,
        [today]: {
          ...day,
          total: Math.max(0, day.total + amount - entry.amount),
          entries: day.entries.map((item) => item.id === id ? { ...item, amount } : item),
        },
      }
    })
    setNotice('Entry amount updated')
  }

  const removeWaterEntry = (id: string) => {
    setLogs((previous) => {
      const day = previous[today] ?? { total: 0, entries: [] }
      const entry = day.entries.find((item) => item.id === id)
      if (!entry) return previous
      return {
        ...previous,
        [today]: {
          ...day,
          total: Math.max(0, day.total - entry.amount),
          entries: day.entries.filter((item) => item.id !== id),
        },
      }
    })
    setNotice('Entry removed')
  }

  const saveWelcome = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const name = String(formData.get('name') ?? '').trim()
    const goal = Number(formData.get('goal'))
    if (!name || !Number.isFinite(goal) || goal < 250) return
    setProfile({
      name,
      goal,
      age: Number(formData.get('age')) || 0,
      sex: String(formData.get('sex') ?? ''),
      weight: Number(formData.get('weight')) || 0,
      activity: String(formData.get('activity') ?? ''),
    })
  }

  const handleGoogleCredential = async (response: GoogleCredentialResponse) => {
    if (!googleClientId) throw new Error('Google sign-in is not configured for this app.')
    if (typeof response.credential !== 'string' || !response.credential.trim() || !response.nonce) {
      throw new Error('Google returned an incomplete sign-in response. Please try again.')
    }
    const androidPresenter = Capacitor.getPlatform() === 'android' && googleClientId === DEFAULT_GOOGLE_CLIENT_ID
      ? QUENCH_ANDROID_CLIENT_ID : undefined
    const verifiedIdentity = await verifyGoogleCredential(response.credential, googleClientId, response.nonce, androidPresenter)
    const account: GoogleAccount = {
      name: verifiedIdentity.name ?? verifiedIdentity.email.split('@')[0],
      email: verifiedIdentity.email,
      ...(verifiedIdentity.picture ? { picture: verifiedIdentity.picture } : {}),
    }
    setGoogleAccount(account)
    setProfile((current) => current.name ? current : { ...current, name: account.name || 'Google user' })
    setNotice('Google account verified.')
  }

  const signOutFromGoogle = () => {
    window.google?.accounts.id.disableAutoSelect()
    if (Capacitor.getPlatform() === 'android') {
      void NativeGoogleAuth.signOut().catch((error: unknown) => console.warn('Native Google sign-out could not clear credential state.', error))
    }
    setGoogleAccount(null)
    setNotice('Signed out of Google. Your hydration data remains on this device.')
  }

  const setReminderEnabled = async () => {
    if (reminders.enabled) {
      setReminders((current) => ({ ...current, enabled: false }))
      return
    }
    let notificationPermission: NotificationPermission | 'unsupported' = 'unsupported'
    if (Capacitor.getPlatform() === 'android') {
      try {
        let permission = await HydrationReminder.checkNotificationPermission()
        if (!permission.enabled) permission = await HydrationReminder.requestNotificationPermission()
        notificationPermission = permission.enabled ? 'granted' : 'denied'
        setNotificationPermission(notificationPermission)
      } catch (error) {
        console.warn('Android notification permission could not be requested.', error)
        notificationPermission = 'denied'
      }
    } else if ('Notification' in window) {
      notificationPermission = Notification.permission
      if (notificationPermission === 'default') {
        try {
          notificationPermission = await Notification.requestPermission()
          setNotificationPermission(notificationPermission)
        } catch (error) {
          console.warn('Notification permission could not be requested.', error)
        }
      }
    }
    lastReminderAt.current = Date.now()
    try { window.localStorage.setItem('droplet-last-reminder', String(lastReminderAt.current)) } catch (error) {
      console.warn('Quench could not persist the reminder timestamp.', error)
    }
    setReminders((current) => ({ ...current, enabled: true }))
    setNotice(notificationPermission === 'granted'
      ? (Capacitor.getPlatform() === 'android' ? 'Hydration reminders are on, including background alerts' : 'Hydration reminders are on')
      : 'In-app reminders are on. Allow notifications in device settings for alerts outside the app.')
  }

  const sharePage = async () => {
    try {
      if (navigator.share) await navigator.share({ title: document.title, text: 'Track your hydration with Quench.', url: window.location.href })
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(window.location.href)
        setNotice('Page link copied to clipboard')
      } else {
        setNotice('Sharing is not supported in this browser')
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.error('The page could not be shared.', error)
      setNotice('The page could not be shared')
    }
  }

  const installApp = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      if (choice.outcome === 'accepted') setNotice('Quench is being installed')
      setInstallPrompt(null)
    } catch (error) {
      console.error('Quench could not be installed.', error)
      setNotice('Installation is not available right now')
    }
  }

  const completeReminder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = Number(reminderAmount)
    if (!Number.isFinite(amount) || amount <= 0) return
    addWater(amount)
    reminderOpenRef.current = false
    setReminderOpen(false)
  }

  const dismissReminder = () => {
    reminderOpenRef.current = false
    setReminderOpen(false)
  }

  const navigate = (nextScreen: Screen) => {
    setScreen(nextScreen)
    setDrawerOpen(false)
  }

  if (!profile.name) {
    return (
      <main className="welcome-page">
        <AquariumBackdrop />
        <div className="welcome-orbit orbit-one" />
        <div className="welcome-orbit orbit-two" />
        <section className="welcome-panel">
          <Brand />
          <div className="welcome-art" aria-hidden="true"><span className="drop drop-large" /><span className="drop drop-small" /><span className="ripple ripple-one" /><span className="ripple ripple-two" /></div>
          <p className="eyebrow">A clearer way to stay hydrated</p>
          <h1>Make room<br />for a little <em>more water.</em></h1>
          <p className="welcome-copy">A gentle nudge, a clearer view of your day, and a little care for the person in the mirror.</p>
          <form className="profile-form" onSubmit={saveWelcome}>
            <label>Your name<input name="name" autoComplete="given-name" placeholder="What should we call you?" required /></label>
            <label>Daily water goal <span className="field-suffix"><input name="goal" type="number" min="250" step="250" defaultValue="2000" required /><span>ml</span></span></label>
            <label>Age <input name="age" type="number" min="1" max="120" placeholder="Optional" /></label>
            <label>Sex <SelectField name="sex" label="Sex" defaultValue="" onChange={() => {}} options={[{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }]} /></label>
            <label>Weight <span className="field-suffix"><input name="weight" type="number" min="1" max="500" step="0.1" placeholder="Optional" /><span>kg</span></span></label>
            <label>Activity level <SelectField name="activity" label="Activity level" defaultValue="" onChange={() => {}} options={[{ value: '', label: 'Choose if you like' }, { value: 'low', label: 'Mostly sitting' }, { value: 'moderate', label: 'Moderately active' }, { value: 'high', label: 'Very active' }]} /></label>
            <button className="button button-primary welcome-submit" type="submit">Start my day <span aria-hidden="true">↗</span></button>
          </form>
          <div className="welcome-google">
            <div className="auth-divider"><span>or continue with Google</span></div>
            <GoogleSignInButton clientId={googleClientId} onCredential={handleGoogleCredential} />
          </div>
          <p className="privacy-note">Your progress stays on this device. Google sign-in does not sync your hydration data.</p>
        </section>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <AquariumBackdrop />
      <aside className="sidebar">
        <Brand />
        <p className="nav-caption">YOUR SPACE</p>
        <Navigation active={screen} onChange={navigate} onShare={sharePage} onRate={() => setRated(true)} />
        <div className="sidebar-bottom">
          <div className="sidebar-watermark" aria-hidden="true"><span className="drop" /></div>
          <p>Small sips add up.</p>
          <span>Made for your everyday</span>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><button className="menu-button" aria-label="Open navigation menu" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>☰</button><Brand /></div>
          <p className="date-label">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
          {googleAccount ? (
            <div className="account-actions">
              <div className="google-account">
                {googleAccount.picture ? <img className="google-avatar" src={googleAccount.picture} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{googleAccount.name.charAt(0).toUpperCase()}</span>}
                <span className="google-account-details"><strong>{googleAccount.name}</strong><small>{googleAccount.email}</small></span>
              </div>
              <button className="signout-button" onClick={signOutFromGoogle}>Sign out</button>
            </div>
          ) : <GoogleSignInButton compact clientId={googleClientId} onCredential={handleGoogleCredential} />}
        </header>

        <main className="page-content">
          {screen === 'home' && <HomeScreen name={profile.name} goal={profile.goal} total={todayLog.total} remaining={remaining} progress={progress} entries={todayLog.entries} quickAmounts={quickAmounts} onAdd={addWater} onNavigate={navigate} />}
          {screen === 'intake' && <IntakeScreen total={todayLog.total} goal={profile.goal} entries={todayLog.entries} quickAmounts={quickAmounts} customAmount={customAmount} onCustomAmount={setCustomAmount} onAdd={addWater} onUpdateEntry={updateWaterEntry} onRemoveEntry={removeWaterEntry} />}
          {screen === 'reminders' && <ReminderScreen settings={reminders} onChange={setReminders} onToggle={setReminderEnabled} sound={reminderSound} onSoundChange={setReminderSound} onPreviewSound={playReminderSound} permission={notificationPermission} />}
          {screen === 'history' && <HistoryScreen logs={logs} goal={profile.goal} />}
          {screen === 'settings' && <SettingsScreen profile={profile} onChange={setProfile} reminders={reminders} quickAmounts={quickAmounts} onQuickAmountsChange={setQuickAmounts} installAvailable={Boolean(installPrompt)} onInstall={installApp} onSave={() => setNotice('Your preferences are saved on this device')} />}
        </main>
      </div>

      <div className={`toast ${notice ? `toast-visible toast-${getNoticeTone(notice)}` : ''}`} role={getNoticeTone(notice) === 'error' ? 'alert' : 'status'} aria-live={getNoticeTone(notice) === 'error' ? 'assertive' : 'polite'}>{notice}</div>
      <div className="mobile-nav"><Navigation active={screen} onChange={navigate} compact /></div>
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}><aside className="mobile-drawer" aria-label="Navigation drawer" onClick={(event) => event.stopPropagation()}><button className="drawer-close" aria-label="Close navigation menu" onClick={() => setDrawerOpen(false)}>×</button><Brand /><p className="nav-caption">YOUR SPACE</p><Navigation active={screen} onChange={navigate} onShare={sharePage} onRate={() => { setRated(true); setDrawerOpen(false) }} /></aside></div>}
      {reminderOpen && <div className="dialog-backdrop"><section className="reminder-dialog" role="dialog" aria-modal="true" aria-labelledby="hydration-dialog-title"><p className="eyebrow">A GENTLE REMINDER</p><h2 id="hydration-dialog-title">Time to hydrate!</h2><p>Time to hydrate! Take care of your body, be hydrated.</p><form onSubmit={completeReminder}><label htmlFor="reminder-amount">How much did you drink?</label><div className="custom-form"><input id="reminder-amount" type="number" min="1" step="1" value={reminderAmount} onChange={(event) => setReminderAmount(event.target.value)} required /><span className="unit-label">ml</span><button className="button button-primary" type="submit">Mark as Done</button></div></form><button className="button button-outline" onClick={dismissReminder}>Ignore</button></section></div>}
      {rated && <div className="dialog-backdrop" onClick={() => setRated(false)}><section className="reminder-dialog rating-dialog" role="dialog" aria-modal="true" aria-labelledby="rating-title" onClick={(event) => event.stopPropagation()}><button className="drawer-close" aria-label="Close rating dialog" onClick={() => setRated(false)}>×</button><p className="eyebrow">YOUR FEEDBACK</p><h2 id="rating-title">Enjoying Quench?</h2><p>Choose a rating for this app.</p><div className="rating-stars">{[1, 2, 3, 4, 5].map((rating) => <button key={rating} aria-label={`${rating} star${rating > 1 ? 's' : ''}`} onClick={() => { setRated(false); setNotice('Thank you for rating Quench!') }}>★</button>)}</div></section></div>}
    </div>
  )
}

function GoogleSignInButton({ clientId, onCredential, compact = false }: { clientId?: string; onCredential: (response: GoogleCredentialResponse) => Promise<void>; compact?: boolean }) {
  const buttonRef = useRef<HTMLDivElement>(null)
  const onCredentialRef = useRef(onCredential)
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(Boolean(clientId))
  const [authError, setAuthError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [nativeBusy, setNativeBusy] = useState(false)
  const isNativeAndroid = Capacitor.getPlatform() === 'android'
  onCredentialRef.current = onCredential

  const completeCredential = async (response: GoogleCredentialResponse) => {
    setAuthError('')
    setVerifying(true)
    try {
      await onCredentialRef.current(response)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Google account verification failed. Please try again.')
    } finally {
      setVerifying(false)
    }
  }

  const signInNatively = async () => {
    if (!clientId || nativeBusy) return
    setNativeBusy(true)
    setAuthError('')
    try {
      const nonceBytes = crypto.getRandomValues(new Uint8Array(32))
      const nonce = Array.from(nonceBytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      const response = await NativeGoogleAuth.signIn({ serverClientId: clientId, nonce })
      await completeCredential({ credential: response.credential, nonce })
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : isRecord(error) && typeof error.message === 'string' ? error.message : 'Google sign-in could not be completed. Please try again.')
    } finally {
      setNativeBusy(false)
    }
  }

  useEffect(() => {
    if (isNativeAndroid) {
      setLoading(false)
      return
    }
    if (!clientId || !buttonRef.current) return
    let cancelled = false
    const container = buttonRef.current
    const showLoadError = () => {
      if (!cancelled) {
        setLoading(false)
        setLoadError(true)
      }
    }
    const renderGoogleButton = () => {
      if (cancelled) return
      const identity = window.google?.accounts.id
      if (!identity) {
        showLoadError()
        return
      }
      const nonceBytes = crypto.getRandomValues(new Uint8Array(32))
      const nonce = Array.from(nonceBytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      identity.initialize({
        client_id: clientId,
        nonce,
        callback: (response) => { void completeCredential({ ...response, nonce }) },
      })
      identity.renderButton(container, {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        width: Math.min(compact ? 170 : 320, container.parentElement?.clientWidth || 320),
      })
      setLoading(false)
    }

    if (window.google?.accounts.id) {
      renderGoogleButton()
    } else {
      let script = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
      if (!script) {
        script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.async = true
        script.defer = true
        script.dataset.googleIdentity = 'true'
        script.addEventListener('load', renderGoogleButton, { once: true })
        script.addEventListener('error', showLoadError, { once: true })
        document.head.appendChild(script)
      } else {
        script.addEventListener('load', renderGoogleButton, { once: true })
        script.addEventListener('error', showLoadError, { once: true })
      }
    }

    return () => {
      cancelled = true
    }
  }, [clientId, compact, isNativeAndroid])

  if (isNativeAndroid) {
    return (
      <div className={`google-signin ${compact ? 'google-signin-compact' : ''}`}>
        <button className="button button-outline native-google-signin" type="button" onClick={() => void signInNatively()} disabled={!clientId || nativeBusy}>
          <span aria-hidden="true">G</span> {verifying ? 'Verifying your account…' : nativeBusy ? 'Connecting to Google…' : 'Sign in with Google'}
        </button>
        {authError && <p className="google-signin-message" role="alert">{authError}</p>}
      </div>
    )
  }

  return (
    <div className={`google-signin ${compact ? 'google-signin-compact' : ''}`}>
      {clientId ? (
        <>
          <div ref={buttonRef} />
          {loading && !loadError && <p className="google-signin-message google-signin-loading" role="status"><span className="loading-spinner" aria-hidden="true" />Loading Google sign-in…</p>}
          {verifying && <p className="google-signin-message" role="status">Verifying your Google account…</p>}
          {authError && <p className="google-signin-message" role="alert">{authError}</p>}
          {loadError && <p className="google-signin-message" role="alert">Google sign-in could not load. Check your connection and try again.</p>}
        </>
      ) : <p className="google-signin-message">Google sign-in needs a Google OAuth client ID. See the setup steps in README.</p>}
    </div>
  )
}

function AquariumBackdrop() {
  return (
    <div className="aquarium-backdrop" aria-hidden="true">
      <svg className="aquarium-fish aquarium-fish-one" viewBox="0 0 160 80">
        <path d="M18 40C36 14 82 12 111 40 82 68 36 66 18 40Z" />
        <path d="m108 40 35-27-7 27 7 27-35-27Z" />
        <circle cx="39" cy="34" r="3" />
      </svg>
      <svg className="aquarium-fish aquarium-fish-two" viewBox="0 0 160 80">
        <path d="M18 40C36 14 82 12 111 40 82 68 36 66 18 40Z" />
        <path d="m108 40 35-27-7 27 7 27-35-27Z" />
        <circle cx="39" cy="34" r="3" />
      </svg>
      <span className="aquarium-bubble aquarium-bubble-one" />
      <span className="aquarium-bubble aquarium-bubble-two" />
      <span className="aquarium-bubble aquarium-bubble-three" />
    </div>
  )
}

function Brand() {
  return <div className="brand"><span className="brand-mark"><span className="drop" /></span><span>quench<span className="brand-period">.</span></span></div>
}

type NavigationProps = { active: Screen; onChange: (screen: Screen) => void; onShare?: () => void; onRate?: () => void; compact?: boolean }
function Navigation({ active, onChange, onShare, onRate, compact = false }: NavigationProps) {
  const items: { id: Screen; label: string; mark: string }[] = [
    { id: 'home', label: 'Home', mark: '01' },
    { id: 'intake', label: 'Log water', mark: '02' },
    { id: 'reminders', label: 'Reminders', mark: '03' },
    { id: 'history', label: 'History', mark: '04' },
    ...(!compact ? [{ id: 'settings' as Screen, label: 'Settings', mark: '05' }] : []),
  ]
  return <nav className={compact ? 'navigation navigation-compact' : 'navigation'} aria-label="Main navigation">
    {items.map((item) => <button key={item.id} className={`nav-item ${active === item.id ? 'nav-active' : ''}`} onClick={() => onChange(item.id)} aria-current={active === item.id ? 'page' : undefined}>
      <span className="nav-mark">{item.mark}</span><span>{item.label}</span><span className="nav-arrow" aria-hidden="true">↗</span>
    </button>)}
    {!compact && <div className="navigation-extras"><button className="nav-item" onClick={onShare}><span className="nav-mark">↗</span><span>Share Page</span></button><button className="nav-item" onClick={onRate}><span className="nav-mark">★</span><span>Rate this App</span></button></div>}
  </nav>
}

type HomeProps = { name: string; goal: number; total: number; remaining: number; progress: number; entries: Entry[]; quickAmounts: QuickAmounts; onAdd: (amount: number) => void; onNavigate: (screen: Screen) => void }
function HomeScreen({ name, goal, total, remaining, progress, entries, quickAmounts, onAdd, onNavigate }: HomeProps) {
  const firstName = name.split(' ')[0]
  return <>
    <section className="page-heading">
      <div><p className="eyebrow">YOUR DAILY PAUSE</p><h1>Hello, {firstName}<span className="heading-period">.</span></h1><p className="heading-subtitle">A little water goes a long way.</p></div>
      <button className="button button-outline" onClick={() => onNavigate('intake')}>Log water <span aria-hidden="true">＋</span></button>
    </section>
    <section className="dashboard-grid">
      <article className="today-card">
        <div className="card-topline"><span>DAILY HYDRATION</span><span className="today-dot">TODAY</span></div>
        <div className="hydration-layout">
          <div className="progress-dial" style={{ '--progress': `${progress}%` } as React.CSSProperties}>
            <div className="dial-inner"><span className="dial-droplet"><span className="drop" /></span><strong>{progress}<small>%</small></strong><span className="dial-label">of your goal</span></div>
          </div>
          <div className="hydration-numbers"><p className="intake-number">{total.toLocaleString()}<span> ml</span></p><p className="muted-text">of {goal.toLocaleString()} ml daily goal</p><div className="remaining-block"><span className="remaining-rule" /><div><strong>{remaining.toLocaleString()} ml</strong><span>left to reach your goal</span></div></div></div>
        </div>
        <div className="goal-track"><span style={{ width: `${progress}%` }} /></div>
        <div className="card-footer"><span>Every glass counts.</span><button className="text-button" onClick={() => onNavigate('history')}>View progress <span aria-hidden="true">↗</span></button></div>
        <div className="card-ripples" aria-hidden="true"><span /><span /></div>
      </article>
      <article className="quick-card">
        <div className="card-topline"><span>QUICK ADD</span><span className="quiet-label">ONE TAP</span></div>
        <h2>A glass, right now?</h2><p>Choose your usual pour.</p>
        <div className="quick-options">{quickAmounts.slice(0, 3).map((amount, index) => <button key={index} className="quick-option" onClick={() => onAdd(amount)}><span className="mini-drop"><span className="drop" /></span><strong>{amount}</strong><small>ml</small></button>)}</div>
        <button className="text-button quick-custom" onClick={() => onNavigate('intake')}>Enter a different amount <span aria-hidden="true">↗</span></button>
      </article>
      <article className="recent-card">
        <div className="section-title-row"><div><p className="eyebrow">YOUR RHYTHM</p><h2>Today's sips</h2></div><button className="text-button" onClick={() => onNavigate('intake')}>All entries <span aria-hidden="true">↗</span></button></div>
        {entries.length ? <div className="entry-list">{entries.slice(0, 3).map((entry) => <EntryRow key={entry.id} entry={entry} />)}</div> : <div className="empty-state"><span className="empty-drop"><span className="drop" /></span><p>Your first sip is waiting.</p><span>Log a glass to start your day.</span><button className="text-button empty-action" onClick={() => onNavigate('intake')}>Log your first glass <span aria-hidden="true">↗</span></button></div>}
      </article>
      <article className="reminder-promo">
        <div className="promo-mark"><span className="drop" /></div><div><p className="eyebrow">A GENTLE NUDGE</p><h2>Let the day remind you.</h2><p>Set a rhythm that feels like yours.</p></div><button aria-label="Open reminder settings" className="round-arrow" onClick={() => onNavigate('reminders')}>↗</button>
      </article>
    </section>
  </>
}

function EntryRow({ entry, onUpdate, onRemove }: { entry: Entry; onUpdate?: (amount: number) => void; onRemove?: () => void }) {
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(String(entry.amount))
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const updatedAmount = Number(amount)
    if (!Number.isFinite(updatedAmount) || updatedAmount <= 0 || !onUpdate) return
    onUpdate(updatedAmount)
    setEditing(false)
  }

  return <div className="entry-row">
    <span className="entry-icon"><span className="drop" /></span>
    {editing ? <form className="entry-edit-form" onSubmit={handleSubmit}>
      <label className="sr-only" htmlFor={`entry-amount-${entry.id}`}>Correct amount in milliliters</label>
      <input id={`entry-amount-${entry.id}`} type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required />
      <span>ml</span>
      <button className="entry-action" type="submit">Save</button>
      <button className="entry-action entry-cancel" type="button" onClick={() => { setAmount(String(entry.amount)); setEditing(false) }}>Cancel</button>
    </form> : <>
      <div className="entry-meta"><strong>{entry.amount} ml</strong><span>Water</span></div>
      <time>{entry.time}</time>
      {onUpdate && <button className="entry-action" type="button" onClick={() => { setAmount(String(entry.amount)); setEditing(true) }}>Edit</button>}
      {onRemove && <button className="entry-action entry-remove" type="button" onClick={onRemove}>Remove</button>}
    </>}
  </div>
}

type IntakeProps = { total: number; goal: number; entries: Entry[]; quickAmounts: QuickAmounts; customAmount: string; onCustomAmount: (value: string) => void; onAdd: (amount: number) => void; onUpdateEntry: (id: string, amount: number) => void; onRemoveEntry: (id: string) => void }
function IntakeScreen({ total, goal, entries, quickAmounts, customAmount, onCustomAmount, onAdd, onUpdateEntry, onRemoveEntry }: IntakeProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onAdd(Number(customAmount)) }
  return <>
    <section className="page-heading"><div><p className="eyebrow">WATER INTAKE</p><h1>Log a glass<span className="heading-period">.</span></h1><p className="heading-subtitle">Keep a little record of every sip.</p></div><div className="intake-summary"><strong>{total.toLocaleString()}<small> ml</small></strong><span>of {goal.toLocaleString()} ml today</span></div></section>
    <section className="intake-layout">
      <article className="surface-card intake-entry-card"><p className="eyebrow">QUICK POUR</p><h2>How much did you drink?</h2><p className="section-copy">Tap a familiar amount, add your own, or edit an entry below.</p><div className="preset-grid">{quickAmounts.map((amount, index) => <button key={index} className="preset-button" onClick={() => onAdd(amount)}><span className="preset-drop"><span className="drop" /></span><strong>{amount}</strong><span>ml</span></button>)}</div>
        <div className="form-divider"><span />or enter an amount<span /></div>
        <form className="custom-form" onSubmit={handleSubmit}><label className="sr-only" htmlFor="custom-amount">Amount in milliliters</label><input id="custom-amount" type="number" min="1" step="1" placeholder="e.g. 300" value={customAmount} onChange={(event) => onCustomAmount(event.target.value)} required /><span className="unit-label">ml</span><button className="button button-primary" type="submit">Add to today <span aria-hidden="true">＋</span></button></form>
      </article>
      <article className="surface-card intake-history-card"><div className="section-title-row"><div><p className="eyebrow">TODAY SO FAR</p><h2>Your entries</h2></div><span className="entry-count">{entries.length} {entries.length === 1 ? 'glass' : 'glasses'}</span></div>
        {entries.length ? <div className="entry-list full-entry-list">{entries.map((entry) => <EntryRow key={entry.id} entry={entry} onUpdate={(amount) => onUpdateEntry(entry.id, amount)} onRemove={() => onRemoveEntry(entry.id)} />)}</div> : <div className="empty-state compact-empty"><span className="empty-drop"><span className="drop" /></span><p>No water logged yet.</p><span>Your entries will show up here.</span><button className="text-button empty-action" type="button" onClick={() => document.getElementById('custom-amount')?.focus()}>Enter your first amount <span aria-hidden="true">↓</span></button></div>}
      </article>
    </section>
  </>
}

function ReminderScreen({ settings, onChange, onToggle, sound, onSoundChange, onPreviewSound, permission }: {
  settings: ReminderSettings
  onChange: (settings: ReminderSettings) => void
  onToggle: () => void
  sound: ReminderSound
  onSoundChange: (sound: ReminderSound) => void
  onPreviewSound: () => void
  permission: NotificationPermission | 'unsupported'
}) {
  const changeSound = (value: string) => {
    const option = reminderSounds.find((item) => item.value === value)
    if (option) onSoundChange(option.value)
  }
  const setHoursPreset = (hoursPreset: ReminderHoursPreset) => {
    if (hoursPreset === 'anytime') {
      onChange({ ...settings, hoursPreset, start: '00:00', end: '23:59' })
    } else if (hoursPreset === 'daytime') {
      onChange({ ...settings, hoursPreset, start: '08:00', end: '22:00' })
    } else {
      onChange({ ...settings, hoursPreset })
    }
  }
  return <>
    <section className="page-heading"><div><p className="eyebrow">A LITTLE AT A TIME</p><h1>Find your rhythm<span className="heading-period">.</span></h1><p className="heading-subtitle">Gentle reminders, on your terms.</p></div><span className={`status-pill ${settings.enabled ? 'status-on' : ''}`}><span />{settings.enabled ? 'Reminders on' : 'Reminders off'}</span></section>
    <section className="reminder-layout">
      <article className="reminder-feature"><div className="reminder-art" aria-hidden="true"><span className="reminder-drop"><span className="drop" /></span><span className="art-ripple art-ripple-one" /><span className="art-ripple art-ripple-two" /></div><p className="eyebrow">YOUR DAILY FLOW</p><h2>Make hydration<br />part of the <em>background.</em></h2><p>We’ll send a small nudge during the hours you choose. No noise, just a reminder to pause.</p><button className={`button ${settings.enabled ? 'button-outline' : 'button-primary'}`} onClick={onToggle}>{settings.enabled ? 'Pause reminders' : 'Turn on reminders'} <span aria-hidden="true">{settings.enabled ? 'Ⅱ' : '↗'}</span></button><span className="permission-note">{permission === 'granted' ? (Capacitor.getPlatform() === 'android' ? 'Android notifications are allowed' : 'Browser notifications are allowed') : permission === 'denied' ? (Capacitor.getPlatform() === 'android' ? 'Notifications are blocked in Android app settings' : 'Notifications are blocked in your browser settings') : permission === 'unsupported' ? 'This browser does not support notifications' : (Capacitor.getPlatform() === 'android' ? 'Android will ask before sending notifications' : 'Your browser will ask before sending notifications')}</span></article>
      <article className="surface-card settings-card">
        <p className="eyebrow">REMINDER SETTINGS</p><h2>Set a gentle pace</h2>
        <label className="setting-row"><span><strong>Remind me every</strong><small>Choose a comfortable interval</small></span><SelectField label="Reminder interval" value={String(settings.interval)} onChange={(value) => onChange({ ...settings, interval: Number(value) })} options={[{ value: '60', label: '1 hour' }, { value: '90', label: '90 minutes' }, { value: '120', label: '2 hours' }]} /></label>
        <div className="hours-setting">
          <strong>Active hours</strong>
          <div className="schedule-presets" role="group" aria-label="Reminder active hours">
            {([
              ['anytime', 'Any time'],
              ['daytime', 'Daytime'],
              ['custom', 'Custom'],
            ] as const).map(([preset, label]) => <button key={preset} type="button" className={`schedule-preset ${settings.hoursPreset === preset ? 'schedule-preset-active' : ''}`} aria-pressed={settings.hoursPreset === preset} onClick={() => setHoursPreset(preset)}>{label}</button>)}
          </div>
          {settings.hoursPreset === 'custom' && <div className="custom-hours">
            <label><span>From</span><input aria-label="Reminder start time" type="time" value={settings.start} onChange={(event) => onChange({ ...settings, hoursPreset: 'custom', start: event.target.value })} /></label>
            <label><span>Until</span><input aria-label="Reminder end time" type="time" value={settings.end} onChange={(event) => onChange({ ...settings, hoursPreset: 'custom', end: event.target.value })} /></label>
          </div>}
          <p className="local-time-note">Uses your phone’s local time and adjusts automatically if its time zone changes.</p>
        </div>
        <label className="setting-row"><span><strong>Reminder sound</strong><small>Plays while Quench is open</small></span><SelectField label="Reminder sound" value={sound} onChange={changeSound} options={reminderSounds} /></label>
        <div className="settings-footnote sound-note"><span>Browser notification sounds are controlled by your device.</span><button className="sound-preview" type="button" onClick={onPreviewSound} disabled={sound === 'off'}>Preview</button></div>
        <div className="settings-footnote"><span className="tiny-spark">✳</span><span>Reminders stay quiet outside your chosen hours.</span></div>
      </article>
    </section>
  </>
}

function SettingsScreen({ profile, onChange, reminders, quickAmounts, onQuickAmountsChange, installAvailable, onInstall, onSave }: {
  profile: Profile
  onChange: (profile: Profile) => void
  reminders: ReminderSettings
  quickAmounts: QuickAmounts
  onQuickAmountsChange: (amounts: QuickAmounts) => void
  installAvailable: boolean
  onInstall: () => void
  onSave: () => void
}) {
  const [goalDraft, setGoalDraft] = useState(String(profile.goal))
  const [quickAmountDrafts, setQuickAmountDrafts] = useState(() => quickAmounts.map(String))

  useEffect(() => setGoalDraft(String(profile.goal)), [profile.goal])
  useEffect(() => setQuickAmountDrafts(quickAmounts.map(String)), [quickAmounts])

  const update = (key: keyof Profile, value: string | number) => onChange({ ...profile, [key]: value })
  const commitGoal = () => {
    const goal = Number(goalDraft)
    if (goalDraft.trim() && Number.isFinite(goal) && goal >= 250 && goal <= 20000) {
      update('goal', Math.round(goal))
      setGoalDraft(String(Math.round(goal)))
    } else setGoalDraft(String(profile.goal))
  }
  const commitQuickAmount = (index: number) => {
    const rawAmount = quickAmountDrafts[index] ?? ''
    const amount = Number(rawAmount)
    if (rawAmount.trim() && Number.isInteger(amount) && amount >= 1 && amount <= 5000) {
      const nextAmounts = quickAmounts.map((current, currentIndex) => currentIndex === index ? amount : current)
      onQuickAmountsChange(nextAmounts)
      setQuickAmountDrafts(nextAmounts.map(String))
    } else setQuickAmountDrafts(quickAmounts.map(String))
  }
  const activeHours = reminders.hoursPreset === 'anytime'
    ? 'any time'
    : reminders.hoursPreset === 'daytime'
      ? 'daytime (8:00–22:00)'
      : `custom hours (${reminders.start}–${reminders.end})`
  return <>
    <section className="page-heading"><div><p className="eyebrow">YOUR ACCOUNT</p><h1>Your settings<span className="heading-period">.</span></h1><p className="heading-subtitle">Make Quench feel right for you.</p></div></section>
    <section className="settings-layout">
      <form className="surface-card settings-card profile-settings" onSubmit={(event) => { event.preventDefault(); onSave() }}>
        <p className="eyebrow">PROFILE & DAILY GOAL</p><h2>Your preferences</h2>
        <label className="setting-row"><span><strong>Name</strong><small>How we greet you</small></span><input aria-label="Name" type="text" value={profile.name} onChange={(event) => update('name', event.target.value)} required /></label>
        <label className="setting-row"><span><strong>Age</strong><small>In years (optional)</small></span><input aria-label="Age" type="number" min="1" max="120" value={profile.age || ''} onChange={(event) => update('age', Number(event.target.value))} /></label>
        <label className="setting-row"><span><strong>Sex</strong><small>Optional profile detail</small></span><SelectField label="Sex" value={profile.sex} onChange={(value) => update('sex', value)} options={[{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }]} /></label>
        <label className="setting-row"><span><strong>Weight</strong><small>In kilograms (optional)</small></span><input aria-label="Weight in kilograms" type="number" min="1" max="500" step="0.1" value={profile.weight || ''} onChange={(event) => update('weight', Number(event.target.value))} /></label>
        <label className="setting-row"><span><strong>Activity level</strong><small>Optional profile detail</small></span><SelectField label="Activity level" value={profile.activity} onChange={(value) => update('activity', value)} options={[{ value: '', label: 'Choose activity' }, { value: 'low', label: 'Mostly sitting' }, { value: 'moderate', label: 'Moderately active' }, { value: 'high', label: 'Very active' }]} /></label>
        <label className="setting-row"><span><strong>Daily water goal</strong><small>Target amount each day</small></span><span className="setting-number"><input aria-label="Daily water goal in milliliters" type="number" min="250" max="20000" step="250" value={goalDraft} onChange={(event) => setGoalDraft(event.target.value)} onBlur={commitGoal} /><small>ml</small></span></label>
        <button className="button button-primary settings-save" type="submit">Save preferences</button>
      </form>
      <div className="settings-side">
        <article className="surface-card settings-card"><p className="eyebrow">QUICK-ADD AMOUNTS</p><h2>Your usual pour</h2><p className="section-copy">Set the amounts for your quick-add buttons. These are saved on this device.</p>
          {quickAmounts.map((amount, index) => <label className="setting-row" key={index}><span><strong>Button {index + 1}</strong><small>Amount in milliliters</small></span><span className="setting-number"><input aria-label={`Quick-add button ${index + 1} amount in milliliters`} type="number" min="1" max="5000" step="1" value={quickAmountDrafts[index] ?? String(amount)} onChange={(event) => setQuickAmountDrafts((current) => current.map((value, currentIndex) => currentIndex === index ? event.target.value : value))} onBlur={() => commitQuickAmount(index)} required /><small>ml</small></span></label>)}
          <div className="settings-footnote"><span className="tiny-spark">✳</span><span>Changes update your Home and Log water buttons right away.</span></div>
        </article>
        <article className="surface-card settings-card"><p className="eyebrow">REMINDER SCHEDULE</p><h2>Your daily flow</h2><p className="section-copy">{reminders.enabled ? 'Reminders are on' : 'Reminders are currently off'} · every {reminders.interval} minutes, {activeHours}</p><p className="section-copy">Schedules follow your phone’s local clock. Change them in Reminder settings.</p></article>
        <article className="surface-card settings-card install-card"><p className="eyebrow">TAKE QUENCH WITH YOU</p><h2>Install the app</h2><p className="section-copy">Add Quench to your home screen for an app-like experience.</p>{installAvailable ? <button className="button button-primary" onClick={onInstall}>Install Quench</button> : <p className="install-instructions"><strong>iPhone or iPad:</strong> open this page in Safari, tap Share, then choose “Add to Home Screen”.<br /><br /><strong>Android:</strong> open the browser menu and tap “Install app” or “Add to Home screen”.</p>}</article>
      </div>
    </section>
  </>
}

function HistoryScreen({ logs, goal }: { logs: Record<string, DayLog>; goal: number }) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (6 - index))
    const key = dayKey(date)
    return { key, label: date.toLocaleDateString(undefined, { weekday: 'short' }), dateLabel: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), total: logs[key]?.total ?? 0 }
  }), [logs])
  const average = Math.round(days.reduce((sum, day) => sum + day.total, 0) / 7)
  const goalDays = days.filter((day) => day.total >= goal).length
  const bestDay = Math.max(0, ...days.map((day) => day.total))
  const activeDays = days.filter((day) => day.total > 0).length
  return <>
    <section className="page-heading"><div><p className="eyebrow">LOOKING BACK</p><h1>Your progress<span className="heading-period">.</span></h1><p className="heading-subtitle">Every small step is worth noticing.</p></div><span className="week-label">LAST 7 DAYS</span></section>
    <section className="history-layout">
      <article className="surface-card chart-card"><div className="section-title-row"><div><p className="eyebrow">WEEK AT A GLANCE</p><h2>Water, day by day</h2></div><span className="chart-legend"><i /> Daily goal</span></div>{activeDays > 0 ? <div className="chart-area"><div className="chart-guides"><span>{goal.toLocaleString()} ml</span><span>{Math.round(goal / 2).toLocaleString()} ml</span><span>0 ml</span></div><div className="bar-chart" role="img" aria-label={`Water intake over the last seven days. ${days.map((day) => `${day.label}: ${day.total.toLocaleString()} milliliters`).join(", ")}. Daily goal: ${goal.toLocaleString()} milliliters.`}>{days.map((day) => <div className="bar-column" key={day.key}><div className="bar-track"><span className="goal-line" /><span className={`bar-fill ${day.total >= goal ? 'bar-met' : ''}`} style={{ height: `${Math.min((day.total / Math.max(goal, 1)) * 100, 100)}%` }} title={`${day.total.toLocaleString()} ml`} /></div><span className="bar-day">{day.label}</span></div>)}</div></div> : <div className="history-empty-state"><span className="empty-drop"><span className="drop" /></span><div><strong>Your week starts with one glass.</strong><p>Log some water and your daily progress will appear here.</p></div></div>}<div className="chart-caption"><span>{activeDays > 0 ? 'Keep showing up for yourself.' : 'Your progress is ready when you are.'}</span><span>{activeDays} active {activeDays === 1 ? 'day' : 'days'} this week</span></div></article>
      <section className="stat-grid"><article className="stat-card stat-mint"><p className="eyebrow">DAILY AVERAGE</p><strong>{average.toLocaleString()}<small> ml</small></strong><span>over the last 7 days</span><div className="stat-decoration decoration-wave" /></article><article className="stat-card stat-coral"><p className="eyebrow">GOAL DAYS</p><strong>{goalDays}<small> / 7</small></strong><span>days you met your goal</span><div className="stat-decoration decoration-spark">✳</div></article><article className="stat-card stat-blue"><p className="eyebrow">YOUR BEST DAY</p><strong>{bestDay.toLocaleString()}<small> ml</small></strong><span>your highest intake this week</span><div className="stat-decoration decoration-drop"><span className="drop" /></div></article></section>
      <article className="surface-card history-list-card"><div className="section-title-row"><div><p className="eyebrow">DAILY RECORDS</p><h2>The little details</h2></div><span className="quiet-label">7 DAYS</span></div><div className="daily-records">{[...days].reverse().map((day) => <div className="daily-record" key={day.key}><div className="record-date"><strong>{day.label}</strong><span>{day.dateLabel}</span></div><div className="record-track"><span style={{ width: `${Math.min((day.total / Math.max(goal, 1)) * 100, 100)}%` }} /></div><strong className="record-total">{day.total.toLocaleString()} <small>ml</small></strong><span className={`record-status ${day.total >= goal && day.total > 0 ? 'record-complete' : ''}`}>{day.total >= goal && day.total > 0 ? 'Goal met' : day.total > 0 ? 'In progress' : 'No entries'}</span></div>)}</div></article>
    </section>
  </>
}

export default App
