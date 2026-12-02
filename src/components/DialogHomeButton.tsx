import { useEffect, useRef } from 'react';
import { Home } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export default function DialogHomeButton() {
  const linkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const dialog = linkRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;

    const markUnsaved = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.closest('[data-dialog-home-button]')) return;
      const selector = event.type === 'click'
        ? 'button, [role="combobox"], [role="checkbox"], [role="switch"]'
        : 'input, textarea, select, [role="combobox"], [role="checkbox"], [role="switch"]';
      if (target.closest(selector)) {
        dialog.dataset.homeUnsavedChanges = 'true';
      }
    };

    dialog.addEventListener('input', markUnsaved, true);
    dialog.addEventListener('change', markUnsaved, true);
    dialog.addEventListener('click', markUnsaved, true);

    return () => {
      dialog.removeEventListener('input', markUnsaved, true);
      dialog.removeEventListener('change', markUnsaved, true);
      dialog.removeEventListener('click', markUnsaved, true);
    };
  }, []);

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const hasUnsavedChanges = document.querySelector('[role="dialog"][data-home-unsaved-changes="true"]');
    if (hasUnsavedChanges && !window.confirm('Có thể còn thay đổi chưa lưu. Bạn có chắc muốn về Trang chủ và bỏ các thay đổi này không?')) {
      event.preventDefault();
    }
  };

  return (
    <Button asChild size="sm" variant="outline">
      <Link ref={linkRef} to="/" onClick={handleClick} data-dialog-home-button>
        <Home className="mr-2 h-4 w-4" aria-hidden="true" />
        Trang chủ
      </Link>
    </Button>
  );
}
