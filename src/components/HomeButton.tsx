import { Home } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export default function HomeButton() {
  return (
    <Button asChild size="sm" variant="outline">
      <Link to="/">
        <Home className="mr-2 h-4 w-4" aria-hidden="true" />
        Trang chủ
      </Link>
    </Button>
  );
}
