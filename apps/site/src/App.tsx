import { SITE } from './content';
import { Home } from './pages/Home';
import { Privacy, Terms } from './pages/Legal';

export const ROUTES = {
  '/': { title: SITE.title, description: SITE.description, Page: Home },
  '/termos': {
    title: 'Termos de uso | Vendra',
    description: 'Termos de uso da Vendra.',
    Page: Terms,
  },
  '/privacidade': {
    title: 'Política de privacidade | Vendra',
    description: 'Como a Vendra trata os dados da sua empresa e dos seus contatos.',
    Page: Privacy,
  },
} as const;

export type RoutePath = keyof typeof ROUTES;

export function resolveRoute(pathname: string): RoutePath {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean in ROUTES ? (clean as RoutePath) : '/';
}

export function App({ path }: { path: RoutePath }) {
  const { Page } = ROUTES[path];
  return <Page />;
}
