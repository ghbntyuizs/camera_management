import { ChevronDown, MapPin } from 'lucide-react';
import type { Checkpoint } from './api';

interface Props {
  targets: Checkpoint[];
  checkpoints: Checkpoint[];
  target: string;
  checkpoint: string;
  onTarget: (value: string) => void;
  onCheckpoint: (value: string) => void;
}

export function CameraLocationFilters({ targets, checkpoints, target, checkpoint, onTarget, onCheckpoint }: Props) {
  return <>
    <label className="control group-filter"><MapPin size={16} aria-hidden="true" />
      <select aria-label="Mục tiêu" value={target} onChange={event => onTarget(event.target.value)}>
        <option value="">Tất cả mục tiêu</option>
        {targets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select><ChevronDown size={15} aria-hidden="true" />
    </label>
    <label className="control group-filter"><MapPin size={16} aria-hidden="true" />
      <select aria-label="Checkpoint" value={checkpoint} disabled={!target || !checkpoints.length}
        onChange={event => onCheckpoint(event.target.value)}>
        <option value="">{target ? 'Tất cả checkpoint' : 'Chọn mục tiêu trước'}</option>
        {checkpoints.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select><ChevronDown size={15} aria-hidden="true" />
    </label>
  </>;
}
