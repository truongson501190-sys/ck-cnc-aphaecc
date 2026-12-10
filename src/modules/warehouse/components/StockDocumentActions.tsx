import { useState } from 'react';
import { toast } from 'sonner';
import { RotateCcw, Trash2 } from 'lucide-react';
import { cancelDocument, deleteDocument, type StockDocumentActionState } from '@/api/stockDocument';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface StockDocumentActionsProps {
  documentId: string;
  referenceNumber: string;
  actionState: StockDocumentActionState;
  canDelete: boolean;
  onChanged: () => void;
  showCancelledBadge?: boolean;
}

export function StockDocumentActions({
  documentId,
  referenceNumber,
  actionState,
  canDelete,
  onChanged,
  showCancelledBadge = true,
}: StockDocumentActionsProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleDelete = async () => {
    setIsSubmitting(true);
    try {
      const result = await deleteDocument(documentId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Đã xóa phiếu ${referenceNumber}`);
      setDeleteOpen(false);
      onChanged();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      toast.error('Vui lòng nhập lý do hủy phiếu.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await cancelDocument(documentId, trimmedReason);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Đã hủy phiếu ${referenceNumber}`);
      setCancelOpen(false);
      setReason('');
      onChanged();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (actionState === 'cancelled') {
    if (!showCancelledBadge) return null;
    return (
      <Badge variant="outline" className="border-gray-300 bg-gray-100 text-gray-700">
        Đã hủy
      </Badge>
    );
  }

  if (!canDelete || (actionState !== 'draft' && actionState !== 'posted')) {
    return null;
  }

  return (
    <>
      {actionState === 'draft' ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={() => setDeleteOpen(true)}
            title="Xóa phiếu nháp"
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            Xóa
          </Button>
          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Xóa phiếu nháp {referenceNumber}?</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                Phiếu chưa ghi sổ sẽ bị xóa khỏi hệ thống.
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeleteOpen(false)}
                  disabled={isSubmitting}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void handleDelete()}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Đang xóa...' : 'Xóa phiếu'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-orange-400 text-orange-700 hover:bg-orange-50"
            onClick={() => setCancelOpen(true)}
            title="Hủy phiếu đã ghi sổ"
          >
            <RotateCcw className="mr-1 h-3.5 w-3.5" />
            Hủy phiếu
          </Button>
          <Dialog
            open={cancelOpen}
            onOpenChange={(open) => {
              if (!isSubmitting) {
                setCancelOpen(open);
                if (!open) setReason('');
              }
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Hủy phiếu {referenceNumber}</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                Hệ thống sẽ ghi các bút toán đảo. Không thể hủy nếu tồn kho hiện tại không đủ.
              </p>
              <div className="space-y-2">
                <Label htmlFor={`cancel-reason-${documentId}`}>Lý do hủy (bắt buộc)</Label>
                <Textarea
                  id={`cancel-reason-${documentId}`}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  maxLength={1000}
                  placeholder="Nhập lý do hủy phiếu..."
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCancelOpen(false)}
                  disabled={isSubmitting}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  className="bg-orange-600 text-white hover:bg-orange-700"
                  onClick={() => void handleCancel()}
                  disabled={isSubmitting || !reason.trim()}
                >
                  {isSubmitting ? 'Đang hủy...' : 'Xác nhận hủy'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
