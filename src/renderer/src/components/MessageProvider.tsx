import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Toast } from 'radix-ui'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { Icon } from './Icon'

type Message = { id: number; text: string; error: boolean }
type ShowMessage = (text: string, error?: boolean) => void

const MessageContext = createContext<ShowMessage | null>(null)

export function MessageProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleClose = useCallback((delay: number) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setMessage(null), delay)
  }, [])
  useEffect(() => {
    if (message) scheduleClose(message.error ? 10000 : 4000)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [message, scheduleClose])
  const showMessage = useCallback<ShowMessage>((text, error = false) => {
    setMessage({ id: Date.now(), text, error })
  }, [])

  return <MessageContext.Provider value={showMessage}>
    <Toast.Provider swipeDirection="up">
      {children}
      {message && <Toast.Root key={message.id} className={`global-message ${message.error ? 'global-message-error' : 'global-message-success'}`} style={{ userSelect: 'text' }} type="foreground" duration={Infinity} onSwipeStart={event => event.preventDefault()} onOpenChange={open => { if (!open) setMessage(null) }}>
        {message.error ? <CircleAlert className="global-message-icon" size={17} aria-hidden="true"/> : <CircleCheck className="global-message-icon" size={17} aria-hidden="true"/>}
        <Toast.Description className="global-message-text" onPointerDown={event => { event.stopPropagation(); scheduleClose(10000) }}>{message.text}</Toast.Description>
        <Toast.Close className="global-message-close" aria-label="关闭提示"><Icon name="close" size={14}/></Toast.Close>
      </Toast.Root>}
      <Toast.Viewport className="global-message-viewport" label="消息通知"/>
    </Toast.Provider>
  </MessageContext.Provider>
}

export function useMessage(): ShowMessage {
  const showMessage = useContext(MessageContext)
  if (!showMessage) throw new Error('MessageProvider is missing')
  return showMessage
}
