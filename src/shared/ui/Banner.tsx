import { Icon } from "./Icon";
import s from "./Banner.module.css";

interface Props {
  message: string;
  onRetry?(): void;
  onLogs?(): void;
  onDismiss?(): void;
}

/** Inline error with recovery actions. */
export function Banner({ message, onRetry, onLogs, onDismiss }: Props) {
  return (
    <div className={s.banner} role="alert">
      <div className={s.msg}>
        <Icon name="error" size={18} />
        <span title={message}>{message}</span>
      </div>
      {(onLogs || onRetry || onDismiss) && (
        <div className={s.actions}>
          {onLogs && <button type="button" onClick={onLogs}><Icon name="article" />Open logs</button>}
          {onRetry && (
            <button type="button" onClick={onRetry}>
              <Icon name="refresh" />
              Retry
            </button>
          )}
          {onDismiss && (
            <button type="button" onClick={onDismiss}>
              <Icon name="close" />
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  );
}
