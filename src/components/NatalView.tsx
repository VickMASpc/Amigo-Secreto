import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Dices,
  Eye,
  EyeOff,
  Gift,
  Lock,
  PartyPopper,
  RotateCcw,
  Trophy,
  Undo2,
  X,
} from 'lucide-react';
import {
  resetReveal,
  revealGift,
  saveGuesses,
  startReveal,
  undoLastReveal,
  updateOwnProfile,
} from '../firebase/service';
import { useToast } from '../hooks/useToast';
import type { CurrentUser, EventSettings, ParticipantId, PublicUser } from '../types';
import { Avatar } from './Avatar';

interface NatalViewProps {
  currentUser: CurrentUser;
  publicUsers: PublicUser[];
  settings: EventSettings;
}

export const NatalView: React.FC<NatalViewProps> = ({ currentUser, publicUsers, settings }) => {
  const { showToast } = useToast();
  const reveal = settings.reveal;
  const isAdmin = currentUser.role === 'admin';

  const userById = useMemo(() => new Map(publicUsers.map((u) => [u.id, u])), [publicUsers]);
  const nameOf = (id: ParticipantId | null | undefined) =>
    (id && userById.get(id)?.displayName) || '...';

  // --- relógio do sorteio (animação sincronizada pelo rollEndsAt) ---
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (reveal.status !== 'rolling') return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [reveal.status, reveal.rollEndsAt]);

  const rolling = reveal.status === 'rolling' && now < reveal.rollEndsAt;
  const guessesLocked = reveal.status !== 'idle';
  const presenterId = reveal.currentPresenterId;
  const isPresenter = presenterId === currentUser.id && !rolling && reveal.status !== 'done';

  // --- confirmar quem eu tirei ---
  const [showDrawn, setShowDrawn] = useState(false);
  const [drawnSelection, setDrawnSelection] = useState<ParticipantId | null>(currentUser.drawnUserId);
  const [savingDrawn, setSavingDrawn] = useState(false);
  useEffect(() => {
    if (!showDrawn) setDrawnSelection(currentUser.drawnUserId);
  }, [currentUser.drawnUserId, showDrawn]);

  const handleSaveDrawn = async () => {
    if (!drawnSelection) return;
    setSavingDrawn(true);
    try {
      await updateOwnProfile(currentUser.id, {
        drawnUserId: drawnSelection,
        onboardingCompleted: true,
      });
      setShowDrawn(false);
      showToast('Amigo secreto confirmado em sigilo!', 'success');
    } catch {
      showToast('Não foi possível salvar. Tente de novo.', 'error');
    } finally {
      setSavingDrawn(false);
    }
  };

  // --- palpites ---
  const otherGivers = publicUsers.filter((u) => u.id !== currentUser.id);
  const mySavedGuesses = settings.guesses[currentUser.id] ?? {};
  const savedJson = JSON.stringify(mySavedGuesses);
  const [localGuesses, setLocalGuesses] = useState<Partial<Record<ParticipantId, ParticipantId>>>(
    () => ({ ...mySavedGuesses })
  );
  const guessesDirty = useRef(false);
  useEffect(() => {
    if (!guessesDirty.current) {
      setLocalGuesses({ ...(JSON.parse(savedJson) as typeof localGuesses) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedJson]);

  const [savingGuesses, setSavingGuesses] = useState(false);
  const guessesComplete = otherGivers.every((giver) => localGuesses[giver.id]);
  const guessesSaved =
    guessesComplete && JSON.stringify(localGuesses) === JSON.stringify(mySavedGuesses);

  const handleGuessChange = (giverId: ParticipantId, recipientId: string) => {
    guessesDirty.current = true;
    setLocalGuesses((prev) => {
      const next = { ...prev };
      if (recipientId) next[giverId] = recipientId as ParticipantId;
      else delete next[giverId];
      return next;
    });
  };

  const handleSaveGuesses = async () => {
    if (!guessesComplete) return;
    setSavingGuesses(true);
    try {
      await saveGuesses(currentUser.id, localGuesses);
      guessesDirty.current = false;
      showToast('Palpites salvos! Boa sorte 🎄', 'success');
    } catch {
      showToast('Não foi possível salvar os palpites.', 'error');
    } finally {
      setSavingGuesses(false);
    }
  };

  const whoGuessed = publicUsers.map((user) => {
    const guesses = settings.guesses[user.id] ?? {};
    const needed = publicUsers.length - 1;
    return { user, done: Object.keys(guesses).length >= needed };
  });

  // --- sorteio / revelação ---
  const [confirmRoll, setConfirmRoll] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [manualRecipient, setManualRecipient] = useState<ParticipantId | ''>('');
  const [busy, setBusy] = useState(false);

  const handleRoll = async () => {
    setBusy(true);
    try {
      const starter = publicUsers[Math.floor(Math.random() * publicUsers.length)];
      await startReveal(starter.id);
      setConfirmRoll(false);
    } catch {
      showToast('Não foi possível sortear. Tente de novo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const alreadyReceived = new Set(reveal.revealed.map((pair) => pair.recipientId));

  const handleReveal = async () => {
    if (!presenterId || busy) return;
    let recipientId: ParticipantId | null = null;

    if (isPresenter) {
      recipientId = currentUser.drawnUserId ?? drawnSelection;
      if (!recipientId) {
        showToast('Escolha quem você tirou primeiro.', 'error');
        return;
      }
    } else if (isAdmin) {
      recipientId = manualRecipient || null;
      if (!recipientId) {
        showToast(`Escolha quem ${nameOf(presenterId)} tirou.`, 'error');
        return;
      }
    }
    if (!recipientId) return;

    setBusy(true);
    try {
      if (isPresenter && currentUser.drawnUserId !== recipientId) {
        await updateOwnProfile(currentUser.id, {
          drawnUserId: recipientId,
          onboardingCompleted: true,
        });
      }
      await revealGift(reveal, presenterId, recipientId);
      setConfirmReveal(false);
      setManualRecipient('');
      showToast(`${nameOf(presenterId)} tirou ${nameOf(recipientId)}! 🎁`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao revelar.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    setBusy(true);
    try {
      await undoLastReveal(reveal);
      setConfirmReveal(false);
    } catch {
      showToast('Não foi possível desfazer.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (clearGuesses: boolean) => {
    setBusy(true);
    try {
      await resetReveal(clearGuesses);
      setConfirmReset(false);
      setConfirmReveal(false);
      guessesDirty.current = false;
      showToast('Revelação reiniciada.', 'info');
    } catch {
      showToast('Não foi possível reiniciar.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // --- placar dos palpites ---
  const scoreboard = useMemo(() => {
    if (reveal.status !== 'done') return [];
    const truth = new Map(reveal.revealed.map((pair) => [pair.giverId, pair.recipientId]));
    return publicUsers
      .map((user) => {
        const guesses = settings.guesses[user.id] ?? {};
        const details = Object.entries(guesses).map(([giverId, recipientId]) => ({
          giverId: giverId as ParticipantId,
          recipientId: recipientId as ParticipantId,
          correct: truth.get(giverId as ParticipantId) === recipientId,
        }));
        return { user, details, score: details.filter((d) => d.correct).length };
      })
      .sort((a, b) => b.score - a.score);
  }, [reveal.status, reveal.revealed, settings.guesses, publicUsers]);
  const topScore = scoreboard[0]?.score ?? 0;

  const rollingUser =
    publicUsers.length > 0
      ? publicUsers[Math.floor(now / 130) % publicUsers.length]
      : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Hero */}
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-[#214E3E] to-[#17382C] p-6 text-center text-white shadow-md sm:p-8">
        <div className="text-4xl" aria-hidden="true">🎄</div>
        <h1 className="font-display mt-2 text-3xl font-bold">Modo Natal</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-white/85">
          {reveal.status === 'idle' &&
            'Confirme quem você tirou, palpite quem tirou quem, e quando todo mundo estiver pronto a revelação começa!'}
          {rolling && 'Sorteando quem começa a presentear...'}
          {!rolling && reveal.status !== 'idle' && reveal.status !== 'done' &&
            'A revelação está acontecendo! Quem recebe o presente é o próximo a presentear.'}
          {reveal.status === 'done' && 'Todo mundo revelado! Feliz Natal! 🎅'}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {whoGuessed.map(({ user, done }) => (
            <span
              key={user.id}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                done ? 'bg-white text-[#214E3E]' : 'bg-white/15 text-white/80'
              }`}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : <Gift className="h-3.5 w-3.5" />}
              {user.displayName} {done ? 'palpitou' : 'ainda não palpitou'}
            </span>
          ))}
        </div>
      </section>

      {/* Sorteando */}
      {rolling && rollingUser && (
        <section className="rounded-3xl border border-[#E7E0D5] bg-white p-8 text-center shadow-xs">
          <Dices className="mx-auto h-8 w-8 animate-bounce text-[#B83B35]" />
          <div className="mt-4 flex justify-center">
            <Avatar
              avatar={rollingUser.avatar}
              name={rollingUser.displayName}
              accentColor={rollingUser.accentColor}
              size="xl"
            />
          </div>
          <p className="font-display mt-3 text-2xl font-bold text-[#1F1D1A]">
            {rollingUser.displayName}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#6B655D]">Quem vai começar?</p>
        </section>
      )}

      {/* Vez de presentear */}
      {!rolling && reveal.status !== 'idle' && reveal.status !== 'done' && presenterId && (
        <section className="rounded-3xl border-2 border-[#C8963E]/50 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="flex justify-center">
            <Avatar
              avatar={userById.get(presenterId)?.avatar ?? '🎁'}
              name={nameOf(presenterId)}
              accentColor={userById.get(presenterId)?.accentColor}
              size="xl"
            />
          </div>
          <h2 className="font-display mt-3 text-2xl font-bold text-[#1F1D1A]">
            {isPresenter ? 'É a sua vez de presentear! 🎁' : `${nameOf(presenterId)} está presenteando...`}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#6B655D]">
            {isPresenter
              ? 'Entregue o presente, faça seu discurso e só depois toque no botão para revelar pra todo mundo.'
              : `Aguardando ${nameOf(presenterId)} revelar quem tirou. Fica de olho! 👀`}
          </p>

          {isPresenter && !currentUser.drawnUserId && (
            <div className="mx-auto mt-5 max-w-sm text-left">
              <label className="block text-sm font-bold text-[#1F1D1A]">
                Você ainda não confirmou quem tirou. Quem foi?
              </label>
              <select
                value={drawnSelection ?? ''}
                onChange={(e) => setDrawnSelection((e.target.value || null) as ParticipantId | null)}
                className="mt-2 w-full rounded-2xl border border-[#DFD7CA] bg-[#FAF7F2] px-4 py-3 text-base font-semibold text-[#1F1D1A] outline-none focus:border-[#B83B35]"
              >
                <option value="">Escolher...</option>
                {otherGivers
                  .filter((u) => !alreadyReceived.has(u.id))
                  .map((u) => (
                    <option key={u.id} value={u.id}>{u.displayName}</option>
                  ))}
              </select>
            </div>
          )}

          {isAdmin && !isPresenter && (
            <div className="mx-auto mt-5 max-w-sm text-left">
              <label className="block text-xs font-bold tracking-wide text-[#8C6520] uppercase">
                Admin: registrar por {nameOf(presenterId)}
              </label>
              <select
                value={manualRecipient}
                onChange={(e) => setManualRecipient(e.target.value as ParticipantId | '')}
                className="mt-2 w-full rounded-2xl border border-[#DFD7CA] bg-[#FAF7F2] px-4 py-3 text-base font-semibold text-[#1F1D1A] outline-none focus:border-[#C8963E]"
              >
                <option value="">Quem {nameOf(presenterId)} tirou?</option>
                {publicUsers
                  .filter((u) => u.id !== presenterId && !alreadyReceived.has(u.id))
                  .map((u) => (
                    <option key={u.id} value={u.id}>{u.displayName}</option>
                  ))}
              </select>
            </div>
          )}

          {(isPresenter || isAdmin) && !confirmReveal && (
            <button
              type="button"
              onClick={() => setConfirmReveal(true)}
              disabled={busy}
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-[#B83B35] px-7 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-[#992D28] disabled:opacity-50"
            >
              <Gift className="h-5 w-5" />
              Revelar quem {isPresenter ? 'eu tirei' : `${nameOf(presenterId)} tirou`}!
            </button>
          )}

          {(isPresenter || isAdmin) && confirmReveal && (
            <div className="mx-auto mt-6 max-w-sm rounded-2xl border border-[#B83B35]/30 bg-[#FFF5F5] p-4">
              <p className="text-sm font-bold text-[#992D28]">
                Tem certeza? Isso mostra pra todo mundo na hora.
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={handleReveal}
                  disabled={busy}
                  className="rounded-xl bg-[#B83B35] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#992D28] disabled:opacity-50"
                >
                  {busy ? 'Revelando...' : 'Sim, revelar! 🎉'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReveal(false)}
                  disabled={busy}
                  className="rounded-xl border border-[#DFD7CA] bg-white px-5 py-2.5 text-sm font-bold text-[#1F1D1A] transition hover:bg-[#F4EFE6] disabled:opacity-50"
                >
                  Ainda não
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Já revelados */}
      {reveal.revealed.length > 0 && (
        <section className="rounded-3xl border border-[#E7E0D5] bg-white p-5 shadow-xs sm:p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#1F1D1A]">
            <PartyPopper className="h-5 w-5 text-[#B83B35]" />
            Já revelados ({reveal.revealed.length}/{publicUsers.length})
          </h2>
          <div className="mt-4 space-y-2.5">
            {reveal.revealed.map((pair) => {
              const giver = userById.get(pair.giverId);
              const recipient = userById.get(pair.recipientId);
              return (
                <div
                  key={pair.giverId}
                  className="flex items-center justify-center gap-3 rounded-2xl bg-[#FAF7F2] px-4 py-3"
                >
                  <span className="flex items-center gap-2 font-bold text-[#1F1D1A]">
                    <Avatar avatar={giver?.avatar ?? '🎁'} name={nameOf(pair.giverId)} accentColor={giver?.accentColor} size="sm" />
                    {nameOf(pair.giverId)}
                  </span>
                  <span className="text-lg" aria-hidden="true">🎁➡️</span>
                  <span className="flex items-center gap-2 font-bold text-[#214E3E]">
                    <Avatar avatar={recipient?.avatar ?? '🎁'} name={nameOf(pair.recipientId)} accentColor={recipient?.accentColor} size="sm" />
                    {nameOf(pair.recipientId)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Placar */}
      {reveal.status === 'done' && (
        <section className="rounded-3xl border border-[#E7E0D5] bg-white p-5 shadow-xs sm:p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#1F1D1A]">
            <Trophy className="h-5 w-5 text-[#C8963E]" />
            Quem acertou os palpites?
          </h2>
          <div className="mt-4 space-y-3">
            {scoreboard.map(({ user, details, score }) => (
              <div
                key={user.id}
                className={`rounded-2xl border p-4 ${
                  score === topScore && score > 0
                    ? 'border-[#C8963E]/60 bg-[#FBF3E2]'
                    : 'border-[#ECE6DB] bg-[#FAF7F2]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 font-bold text-[#1F1D1A]">
                    <Avatar avatar={user.avatar} name={user.displayName} accentColor={user.accentColor} size="sm" />
                    {user.displayName}
                    {score === topScore && score > 0 && <Trophy className="h-4 w-4 text-[#C8963E]" />}
                  </span>
                  <span className="text-sm font-extrabold text-[#214E3E]">
                    {details.length === 0 ? 'não palpitou' : `${score}/${details.length} acertos`}
                  </span>
                </div>
                {details.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {details.map((detail) => (
                      <span
                        key={detail.giverId}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          detail.correct
                            ? 'bg-[#214E3E] text-white'
                            : 'bg-white text-[#6B655D] ring-1 ring-[#E7E0D5]'
                        }`}
                      >
                        {detail.correct ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                        {nameOf(detail.giverId)} → {nameOf(detail.recipientId)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Confirmar quem eu tirei + palpites (antes da revelação) */}
      {reveal.status === 'idle' && (
        <>
          <section className="rounded-3xl border border-[#E7E0D5] bg-white p-5 shadow-xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-[#1F1D1A]">
                  <Lock className="h-5 w-5 text-[#214E3E]" />
                  Quem você tirou
                </h2>
                <p className="mt-0.5 text-xs text-[#6B655D]">
                  {currentUser.drawnUserId
                    ? 'Já está confirmado no app. Só você vê isso aqui.'
                    : 'Confirme pra revelação funcionar na sua vez. Só você vê.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDrawn((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-[#DFD7CA] bg-[#FAF7F2] px-4 py-2 text-xs font-bold text-[#1F1D1A] transition hover:bg-[#EFE8DB]"
              >
                {showDrawn ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                {showDrawn ? 'Ocultar' : currentUser.drawnUserId ? 'Ver / Alterar' : 'Confirmar agora'}
              </button>
            </div>

            {showDrawn && (
              <div className="mt-4 border-t border-[#F2ECE2] pt-4">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {otherGivers.map((person) => {
                    const selected = drawnSelection === person.id;
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => setDrawnSelection(person.id)}
                        className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                          selected
                            ? 'border-[#B83B35] bg-[#B83B35]/8 ring-2 ring-[#B83B35]/25'
                            : 'border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white'
                        }`}
                      >
                        <Avatar avatar={person.avatar} name={person.displayName} accentColor={person.accentColor} size="sm" />
                        <span className="flex-1 truncate text-sm font-bold text-[#1F1D1A]">
                          {person.displayName}
                        </span>
                        {selected && <Check className="h-4 w-4 text-[#B83B35]" />}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveDrawn}
                    disabled={savingDrawn || !drawnSelection}
                    className="rounded-2xl bg-[#214E3E] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#193C30] disabled:opacity-50"
                  >
                    {savingDrawn ? 'Salvando...' : 'Salvar em sigilo'}
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-3xl border border-[#E7E0D5] bg-white p-5 shadow-xs sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#1F1D1A]">
              <span aria-hidden="true">🕵️</span>
              Palpite: quem tirou quem?
            </h2>
            <p className="mt-0.5 text-xs text-[#6B655D]">
              Você já sabe quem você tirou — agora tente adivinhar o resto. Os palpites travam
              quando a revelação começar e o placar aparece no final.
            </p>

            <div className="mt-4 space-y-3">
              {otherGivers.map((giver) => {
                const chosenElsewhere = new Set(
                  Object.entries(localGuesses)
                    .filter(([giverId]) => giverId !== giver.id)
                    .map(([, recipientId]) => recipientId)
                );
                const options = publicUsers.filter(
                  (u) => u.id !== giver.id && u.id !== currentUser.drawnUserId
                );
                return (
                  <div
                    key={giver.id}
                    className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#FAF7F2] px-4 py-3"
                  >
                    <span className="flex min-w-36 items-center gap-2 font-bold text-[#1F1D1A]">
                      <Avatar avatar={giver.avatar} name={giver.displayName} accentColor={giver.accentColor} size="sm" />
                      {giver.displayName} tirou
                    </span>
                    <select
                      value={localGuesses[giver.id] ?? ''}
                      onChange={(e) => handleGuessChange(giver.id, e.target.value)}
                      className="min-w-44 flex-1 rounded-xl border border-[#DFD7CA] bg-white px-3.5 py-2.5 text-base font-semibold text-[#1F1D1A] outline-none focus:border-[#214E3E]"
                    >
                      <option value="">Escolher...</option>
                      {options.map((option) => (
                        <option
                          key={option.id}
                          value={option.id}
                          disabled={chosenElsewhere.has(option.id)}
                        >
                          {option.displayName}
                          {chosenElsewhere.has(option.id) ? ' (já usado)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
              {guessesSaved && (
                <span className="inline-flex items-center gap-1 text-sm font-bold text-[#214E3E]">
                  <Check className="h-4 w-4" /> Palpites salvos!
                </span>
              )}
              <button
                type="button"
                onClick={handleSaveGuesses}
                disabled={savingGuesses || !guessesComplete || guessesSaved}
                className="rounded-2xl bg-[#B83B35] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#992D28] disabled:opacity-50"
              >
                {savingGuesses
                  ? 'Salvando...'
                  : guessesSaved
                    ? 'Palpites salvos 🎄'
                    : guessesComplete
                      ? 'Salvar meus palpites'
                      : 'Escolha todos pra salvar'}
              </button>
            </div>
          </section>
        </>
      )}

      {/* Controles do admin */}
      {isAdmin && (
        <section className="rounded-3xl border border-dashed border-[#C8963E]/60 bg-[#FFFBF2] p-5">
          <h2 className="text-sm font-bold tracking-wide text-[#8C6520] uppercase">
            Controle da revelação (só você vê)
          </h2>

          {reveal.status === 'idle' && !confirmRoll && (
            <button
              type="button"
              onClick={() => setConfirmRoll(true)}
              disabled={busy}
              className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-[#214E3E] px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-[#193C30] disabled:opacity-50"
            >
              <Dices className="h-5 w-5" />
              Sortear quem começa! 🎲
            </button>
          )}

          {reveal.status === 'idle' && confirmRoll && (
            <div className="mt-3 rounded-2xl border border-[#C8963E]/40 bg-white p-4">
              <p className="text-sm font-bold text-[#1F1D1A]">
                Começar agora trava os palpites de todo mundo. Todo mundo já palpitou?
              </p>
              <p className="mt-1 text-xs text-[#6B655D]">
                {whoGuessed.filter((w) => w.done).length}/{publicUsers.length} já palpitaram.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRoll}
                  disabled={busy}
                  className="rounded-xl bg-[#214E3E] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#193C30] disabled:opacity-50"
                >
                  {busy ? 'Sorteando...' : 'Sortear! 🎲'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRoll(false)}
                  disabled={busy}
                  className="rounded-xl border border-[#DFD7CA] bg-white px-5 py-2.5 text-sm font-bold text-[#1F1D1A] transition hover:bg-[#F4EFE6] disabled:opacity-50"
                >
                  Esperar mais
                </button>
              </div>
            </div>
          )}

          {reveal.status !== 'idle' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {reveal.revealed.length > 0 && (
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD7CA] bg-white px-4 py-2.5 text-sm font-bold text-[#1F1D1A] transition hover:bg-[#F4EFE6] disabled:opacity-50"
                >
                  <Undo2 className="h-4 w-4" />
                  Desfazer última revelação
                </button>
              )}
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#B83B35]/40 bg-white px-4 py-2.5 text-sm font-bold text-[#B83B35] transition hover:bg-[#FFF5F5] disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reiniciar revelação
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleReset(false)}
                    disabled={busy}
                    className="rounded-xl bg-[#B83B35] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#992D28] disabled:opacity-50"
                  >
                    Reiniciar (manter palpites)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReset(true)}
                    disabled={busy}
                    className="rounded-xl bg-[#1F1D1A] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#33302B] disabled:opacity-50"
                  >
                    Reiniciar e apagar palpites
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    disabled={busy}
                    className="rounded-xl border border-[#DFD7CA] bg-white px-4 py-2.5 text-sm font-bold text-[#1F1D1A] transition hover:bg-[#F4EFE6] disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                </>
              )}
            </div>
          )}

          {guessesLocked && reveal.status !== 'done' && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C6520]">
              <Lock className="h-3.5 w-3.5" /> Palpites travados.
            </p>
          )}
        </section>
      )}
    </div>
  );
};
