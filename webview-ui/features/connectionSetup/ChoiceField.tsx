import { SegmentedControl, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';

/** Below this width four choices no longer fit side by side, and the last ones would be cut off. */
const NARROW = '(max-width: 540px)';

interface ChoiceFieldProps {
  readonly label: string;
  readonly data: readonly { readonly value: string; readonly label: string }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
  readonly color?: string;
}

/** A labelled choice between a few options: side by side, or below each other in a narrow editor. */
export function ChoiceField({ label, data, value, onChange, disabled, color }: ChoiceFieldProps) {
  const narrow = useMediaQuery(NARROW, undefined, { getInitialValueInEffect: false });
  return (
    <div>
      <Text size="sm" fw={500} mb={4}>
        {label}
      </Text>
      <SegmentedControl
        fullWidth
        aria-label={label}
        orientation={narrow ? 'vertical' : 'horizontal'}
        data={[...data]}
        value={value}
        onChange={onChange}
        disabled={disabled}
        color={color}
      />
    </div>
  );
}
