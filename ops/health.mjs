const response = await fetch(
  `http://127.0.0.1:${process.env.PORT || 3000}/healthz`,
  { signal: AbortSignal.timeout(5000) },
);
if (!response.ok) process.exitCode = 1;
