import React, { useEffect, useState } from 'react';
import { Window } from './Window';

export type HelpTab = 'GUIDE' | 'GLOSSARY' | 'TERMS' | 'PRIVACY';

const EMAIL = 'dgcontrerasb@gmail.com';
const WHATSAPP = '573213902708';

const TABS: { id: HelpTab; label: string }[] = [
  { id: 'GUIDE', label: 'Cómo funciona' },
  { id: 'GLOSSARY', label: 'Palabras' },
  { id: 'TERMS', label: 'Términos' },
  { id: 'PRIVACY', label: 'Privacidad' }
];

const WORDS: [string, string][] = [
  ['Ambos marcan', 'Los dos equipos hacen al menos un gol. Un 1-1 cumple; un 2-0 no.'],
  ['Bajas y dudas', 'Jugadores que no van a jugar o que todavía no es seguro que jueguen.'],
  ['Córners', 'Tiros de esquina de los dos equipos sumados.'],
  ['Cuarto 1 y Mitad 1', 'Baloncesto: los puntos de los dos equipos en el primer cuarto o en los dos primeros.'],
  ['Cumplido', 'El partido terminó y el pronóstico acertó. Se marca en verde; si falló, en burdeos.'],
  ['Gana o empata', 'El pronóstico se cumple si el equipo gana y también si empata. Solo falla si pierde.'],
  ['Local y visitante', 'Local es el equipo que juega en su cancha. Siempre aparece primero.'],
  ['Marcador esperado', 'El resultado que la app ve más probable antes de empezar. Es una guía, no una promesa.'],
  ['Más de 2.5 goles', 'Se cumple con 3 goles o más entre los dos equipos. El «.5» está para que no haya empates.'],
  ['Menos de 2.5 goles', 'Se cumple con 0, 1 o 2 goles entre los dos equipos.'],
  ['Porcentaje', 'Qué tan probable es. Un 70% quiere decir que, de cada 10 partidos parecidos, se espera acertar unos 7.'],
  ['Pronóstico de prueba', 'Lo mostramos para ir mejorando la app. No suma en los aciertos.'],
  ['Pronóstico principal', 'El único de cada partido que cuenta en los aciertos.'],
  ['Recomendado', 'Lo que en ese partido es claramente más probable que en los demás de su liga. Si no hay nada claro, dice «Sin recomendado».'],
  ['Triples', 'Baloncesto: canastas de tres puntos de los dos equipos sumadas.']
];

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const Guide: React.FC<{ onOpenTour?: () => void; go: (tab: HelpTab) => void }> = ({ onOpenTour, go }) => (
  <>
    <section>
      <h3>Qué muestra la app</h3>
      <p>Para cada partido, la app revisa cómo vienen los equipos y calcula qué es lo más probable. Tú ves el pronóstico y su porcentaje.</p>
    </section>
    <section>
      <h3>Cómo leer un porcentaje</h3>
      <p>Un 70% quiere decir que, de cada 10 partidos parecidos, se espera acertar unos 7. Los otros 3 fallan. Ningún porcentaje es seguro.</p>
      <div className="gx-ticks big" role="img" aria-label="7 de 10">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < 7 ? '' : 'n'} />)}</div>
    </section>
    <section>
      <h3>Cómo usarla</h3>
      <ol>
        <li>Elige el deporte y el día.</li>
        <li>Mira los recomendados o busca tu equipo.</li>
        <li>Toca un partido para ver las razones, la cancha, los datos, el historial y los jugadores.</li>
        <li>Toca la estrella para guardarlo en Favoritos.</li>
      </ol>
      {onOpenTour && <button type="button" className="gx-link" onClick={onOpenTour}>Ver el recorrido por la app</button>}
    </section>
    <section>
      <h3>Cómo se cuentan los aciertos</h3>
      <p>Cada partido terminado cuenta una sola vez, con el pronóstico principal que guardamos antes de empezar. Ese pronóstico no se cambia después. Los de prueba no suman, y tampoco los partidos cancelados o aplazados.</p>
      <button type="button" className="gx-link" onClick={() => go('GLOSSARY')}>¿No entiendes una palabra?</button>
    </section>
    <section>
      <h3>Solo para mayores de 18 años</h3>
      <p>G METRICS informa; no es una casa de apuestas ni promete ganancias. Si apuestas por tu cuenta, usa solo dinero que puedas perder.</p>
    </section>
  </>
);

const Glossary: React.FC = () => {
  const [search, setSearch] = useState('');
  const q = plain(search.trim());
  const found = WORDS.filter(([word, meaning]) => plain(`${word} ${meaning}`).includes(q));
  return (
    <>
      <input className="gx-in" type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar una palabra" aria-label="Buscar una palabra" />
      {found.length ? (
        <dl>{found.map(([word, meaning]) => <div key={word}><dt>{word}</dt><dd>{meaning}</dd></div>)}</dl>
      ) : <p className="gx-empty">No encontramos esa palabra.</p>}
    </>
  );
};

const Contact: React.FC = () => (
  <p className="contact">
    <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
    <a href={`https://wa.me/${WHATSAPP}`} target="_blank" rel="noopener noreferrer">WhatsApp +57 321 390 2708</a>
  </p>
);

const Terms: React.FC = () => (
  <>
    <section>
      <h3>1. Qué es G METRICS</h3>
      <p>Es un programa de estadística deportiva. Muestra información y pronósticos calculados con datos de partidos. No es una casa de apuestas, no recibe dinero para apostar y no hace apuestas por ti.</p>
    </section>
    <section>
      <h3>2. Quién puede usarla</h3>
      <p>Solo personas mayores de 18 años.</p>
    </section>
    <section>
      <h3>3. Qué pagas</h3>
      <p>Cuando el acceso es de pago, pagas por usar la app durante un tiempo. Ese dinero no es una apuesta ni una inversión.</p>
    </section>
    <section>
      <h3>4. Sin garantías</h3>
      <p>Los pronósticos pueden fallar. G METRICS no garantiza aciertos ni ganancias. Lo que decidas hacer con la información es responsabilidad tuya, y G METRICS no responde por pérdidas de dinero que vengan de esas decisiones.</p>
    </section>
    <section>
      <h3>5. Tu cuenta</h3>
      <p>Cada cuenta funciona en un solo dispositivo a la vez. Si pasas más de 30 días sin entrar, la cuenta se puede eliminar automáticamente.</p>
    </section>
    <section>
      <h3>6. Nombres y escudos</h3>
      <p>Los nombres, escudos y marcas de ligas y equipos son de sus dueños. Se usan solo para identificar cada partido. G METRICS no está afiliada a ellos ni patrocinada por ellos.</p>
    </section>
    <section>
      <h3>7. Contacto</h3>
      <Contact />
    </section>
  </>
);

const Privacy: React.FC = () => (
  <>
    <section>
      <h3>1. Qué datos guardamos</h3>
      <ul>
        <li>Tu correo y tu nombre, cuando entras con Google.</li>
        <li>Un código de tu dispositivo y su tipo, por ejemplo «Android · Chrome».</li>
        <li>La fecha de tu último ingreso y hasta cuándo tienes acceso.</li>
        <li>Tu número de WhatsApp, si nos lo das.</li>
        <li>Las opiniones que envías desde la app.</li>
        <li>Si activas los avisos, el permiso de tu navegador y los partidos que sigues.</li>
      </ul>
    </section>
    <section>
      <h3>2. Para qué los usamos</h3>
      <p>Para dejarte entrar, comprobar que cada cuenta se use en un solo dispositivo, enviarte los avisos que pidas, darte soporte y mejorar la app.</p>
    </section>
    <section>
      <h3>3. Con quién se comparten</h3>
      <p>No vendemos tus datos. Para funcionar, la app usa servicios de otras empresas: Google para el ingreso y las letras, Supabase para guardar la información y Vercel para publicar la página. Los escudos y fotos se cargan desde sitios como ESPN, que reciben tu dirección de internet, como pasa en cualquier página.</p>
    </section>
    <section>
      <h3>4. Lo que queda en tu dispositivo</h3>
      <p>La app guarda en tu navegador tu sesión, tus favoritos, el modo claro u oscuro y una copia de los partidos para abrir más rápido. No usamos cookies de publicidad.</p>
    </section>
    <section>
      <h3>5. Tus derechos</h3>
      <p>La Ley 1581 de 2012 (Habeas Data) te permite conocer, actualizar, corregir o pedir que borremos tus datos, y retirar tu permiso cuando quieras. Escríbenos:</p>
      <Contact />
    </section>
  </>
);

/** Ayuda, palabras, términos y privacidad. */
export const HelpWindow: React.FC<{ onClose: () => void; initialTab: HelpTab; onOpenTour?: () => void }> = ({ onClose, initialTab, onOpenTour }) => {
  const [tab, setTab] = useState<HelpTab>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);
  return (
    <Window title="Ayuda" onClose={onClose} tabs={TABS} tab={tab} onTab={setTab} className="gx-read">
      {tab === 'GUIDE' && <Guide onOpenTour={onOpenTour} go={setTab} />}
      {tab === 'GLOSSARY' && <Glossary />}
      {tab === 'TERMS' && <Terms />}
      {tab === 'PRIVACY' && <Privacy />}
    </Window>
  );
};
