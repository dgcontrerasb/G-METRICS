import { Component, ErrorInfo, ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  public state = { failed: false };

  public static getDerivedStateFromError() {
    return { failed: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('G METRICS: error no capturado:', error, info);
  }

  private reset = () => {
    try {
      localStorage.clear();
    } catch {
      // sin acceso al almacenamiento
    }
    window.location.reload();
  };

  public render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="gx gx-stop">
        <div role="alert">
          <h2>Algo falló al mostrar la app</h2>
          <p>Vuelve a cargarla. Si sigue fallando, borra los datos guardados: tendrás que ingresar otra vez y se quitarán tus favoritos.</p>
          <button type="button" className="gx-btn wide" onClick={() => window.location.reload()}>Volver a cargar</button>
          <button type="button" className="gx-link" onClick={this.reset}>Borrar los datos guardados</button>
        </div>
      </div>
    );
  }
}
