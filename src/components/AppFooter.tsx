import React from 'react';
import type { HelpTab } from './HelpWindow';
import { Brand } from './Brand';
import { PWAInstallButton } from './PWAInstallButton';

export const AppFooter: React.FC<{ onOpenHelp: (tab: HelpTab) => void; onOpenFeedback: () => void }> = ({ onOpenHelp, onOpenFeedback }) => (
  <footer className="gx gx-foot">
    <Brand />
    <nav aria-label="Información">
      <button type="button" onClick={() => onOpenHelp('GUIDE')}>Cómo funciona</button>
      <button type="button" onClick={() => onOpenHelp('TERMS')}>Términos</button>
      <button type="button" onClick={() => onOpenHelp('PRIVACY')}>Privacidad</button>
      <button type="button" onClick={onOpenFeedback}>Dar mi opinión</button>
      <PWAInstallButton variant="footer" />
    </nav>
    <p><b>+18</b> G METRICS es un programa de estadística deportiva. No es una casa de apuestas ni promete ganancias.</p>
  </footer>
);
