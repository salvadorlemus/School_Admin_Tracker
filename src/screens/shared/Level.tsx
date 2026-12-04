import {useState} from 'react';
import {t} from '../../lib/texts';
import {setup} from '../../live/actions';
import {STUDENT_LEVELS, type Student, type StudentLevel} from '../../mock/data';
import {SelectField} from '../../ui/Fields';
import {Banner, Chip} from '../../ui/Display';
import {useToast} from '../../ui/Layers';

/**
 * A student's level at a school (beginner, intermediate, advanced): their teachers set it, or a
 * director, and the staff see it where they judge the student's work (the evaluation form).
 */
export const levelText = (level: StudentLevel) => t(`level.${level}`);

export function LevelChip({level}: { level?: StudentLevel }) {
    return level ? <Chip tone="outline">{levelText(level)}</Chip> : null;
}

/** The level, changed from the student's file (a teacher's own student, or a director's). */
export function LevelField({student}: { student: Student }) {
    const toast = useToast();
    const [level, setLevel] = useState<string>(student.level ?? '');
    const [problem, setProblem] = useState('');
    return (
        <>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <SelectField id="student-level" label={t('level.title')} hint={t('level.hint')} value={level}
                         options={[{value: '', label: t('level.none')}, ...STUDENT_LEVELS.map(key => ({
                             value: key,
                             label: levelText(key)
                         }))]}
                         onChange={async value => {
                             const before = level;
                             setLevel(value);
                             student.level = (value || undefined) as StudentLevel | undefined;
                             const refused = await setup.setStudentLevel(student.school ?? 'colibri', student.id, value || null);
                             if (refused) {
                                 setLevel(before);
                                 student.level = (before || undefined) as StudentLevel | undefined;
                                 return setProblem(refused);
                             }
                             setProblem('');
                             toast(t('level.saved'));
                         }}/>
        </>
    );
}
