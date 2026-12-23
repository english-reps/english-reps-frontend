export function ErrorNotice({
  message,
  retry,
}: {
  message: string;
  retry?: () => void;
}) {
  return (
    <div className="notice" role="alert">
      {message}{" "}
      {retry && (
        <button className="text-button" onClick={retry}>
          重試
        </button>
      )}
    </div>
  );
}

export function Loading() {
  return (
    <p className="loading" role="status">
      正在準備練習…
    </p>
  );
}
