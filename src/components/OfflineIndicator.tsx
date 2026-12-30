import React, { useEffect, useState } from 'react';

export const OfflineIndicator: React.FC = () => {
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (online) return null;
  return (
    <div className="gx gx-toast low" role="status">
      <p>Sin conexión a internet<small>Ves los últimos datos guardados.</small></p>
    </div>
  );
};
