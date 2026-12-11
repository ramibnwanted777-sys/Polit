export interface WorkspaceState {
  id: string;
  name: string;
  category: string;
  language: 'ar' | 'fr' | 'en';
  currency: 'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND';
}

export function createDemoWorkspace(): WorkspaceState {
  return {
    id: 'demo_store_1',
    name: 'متجر العاصمة للذكاء الاصطناعي',
    category: 'Fashion',
    language: 'ar',
    currency: 'DZD',
  };
}
