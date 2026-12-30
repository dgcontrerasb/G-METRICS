import React, { Suspense } from 'react';
import type { HelpTab } from './HelpWindow';

const AdminLicenseModal = React.lazy(() => import('./AdminLicenseModal').then((m) => ({ default: m.AdminLicenseModal })));
const HelpWindow = React.lazy(() => import('./HelpWindow').then((m) => ({ default: m.HelpWindow })));
const Tour = React.lazy(() => import('./Tour').then((m) => ({ default: m.Tour })));

interface Props {
  isAdminModalOpen: boolean;
  onCloseAdminModal: () => void;
  isGuideOpen: boolean;
  onCloseGuideModal: () => void;
  guideInitialTab: HelpTab;
  isOnboardingTourOpen: boolean;
  onCloseOnboardingTour: () => void;
  /** Sin sesión no hay nada que recorrer. */
  onOpenTour?: () => void;
}

/** Ventanas que se pueden abrir desde el ingreso y desde la app. */
export const AppModalsContainer: React.FC<Props> = (p) => (
  <Suspense fallback={null}>
    {p.isAdminModalOpen && <AdminLicenseModal onClose={p.onCloseAdminModal} />}
    {p.isGuideOpen && <HelpWindow onClose={p.onCloseGuideModal} initialTab={p.guideInitialTab} onOpenTour={p.onOpenTour} />}
    {p.isOnboardingTourOpen && <Tour onClose={p.onCloseOnboardingTour} />}
  </Suspense>
);
