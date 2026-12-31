import type { AppTab } from '../types/strategy';

interface HeaderProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; mobileLabel: string }> = [
  { id: 'januar', label: 'Video-Studio', mobileLabel: 'Videos' },
  { id: 'strategie', label: 'Strategie', mobileLabel: 'Dossier' },
  { id: 'nischen', label: 'Nischen', mobileLabel: 'Nischen' },
  { id: 'studio', label: 'Skripte', mobileLabel: 'Skripte' },
  { id: 'trends', label: 'Trends', mobileLabel: 'Trends' },
  { id: 'plan', label: '30-Tage-Plan', mobileLabel: 'Plan' },
];

export function Header({ activeTab, onSelectTab }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#F6F6F4]/95 backdrop-blur-sm border-b border-[#E2E2DE]">
      <div className="max-w-[1280px] mx-auto px-4 md:px-10 h-14 md:h-16 flex items-center justify-between gap-4 md:gap-8">
        <button
          type="button"
          onClick={() => onSelectTab('strategie')}
          className="font-serif text-[20px] md:text-[21px] font-semibold tracking-tight text-[#111110] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2"
        >
          ViralDossier
        </button>

        <nav
          aria-label="Hauptnavigation"
          className="hidden md:flex items-center gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-2 text-[14px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                  isActive
                    ? 'text-[#111110]'
                    : 'text-[#5F5F5B] hover:text-[#111110]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1B3F8B]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab('januar')}
            className="px-3.5 md:px-4 py-2 text-[12.5px] md:text-[13px] font-medium text-white bg-[#1B3F8B] hover:bg-[#14306C] rounded-sm transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] md:min-h-[40px]"
          >
            Tag 1–14 öffnen
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobile Navigation"
        className="md:hidden border-t border-[#E2E2DE] bg-[#F6F6F4]"
      >
        <div className="grid grid-cols-6 px-1.5 py-1 gap-0.5">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`px-0.5 py-2 text-[11.5px] font-medium whitespace-nowrap rounded-sm min-h-[40px] cursor-pointer transition-colors text-center ${
                  isActive
                    ? 'text-[#111110] bg-white border border-[#E2E2DE]'
                    : 'text-[#5F5F5B]'
                }`}
              >
                {item.mobileLabel}
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
