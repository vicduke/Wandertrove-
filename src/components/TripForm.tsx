import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { zodResolver } from '@hookform/resolvers/zod'
import { lazy, Suspense, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { formatKm } from '../lib/distance'
import { findPlace, shortPlaceName } from '../lib/geocode'
import { buildRoute } from '../lib/route'
import { EMPTY_POINT, EMPTY_STOP, isPresetStopType, MAX_DAY, MAX_STOPS, STOP_TYPE_MAX, STOP_TYPES, STOP_TYPE_LABELS, tripDays, tripSchema, type TripFormValues } from '../lib/schemas'
import { Field } from './Field'
import { Spinner } from './Spinner'
import { StopPhotos } from './StopPhotos'

// Leaflet is only downloaded when someone opens the map to place a pin.
const PinPicker = lazy(() => import('./PinPicker'))
const StopMap = lazy(() => import('./StopMap'))

/** The select's value that means "I will type my own type". Never saved. */
const CUSTOM = '__custom__'

/** A place in the form that can be put on the map: the start, the end, or a stop (by its form id). */
type PlacePath = 'start' | 'end' | `stops.${number}`

const EMPTY: TripFormValues = {
  name: '',
  location: '',
  startDate: '',
  endDate: '',
  notes: '',
  isPublic: false,
  start: { ...EMPTY_POINT },
  end: { ...EMPTY_POINT },
  stops: [],
}

interface Props {
  initialValues?: TripFormValues
  submitLabel: string
  onSubmit: (values: TripFormValues) => Promise<void>
  serverError?: ReactNode
}

/** What the map search last said about one stop, keyed by the stop's form id. */
type Lookup = { busy: true } | { busy: false; ok: boolean; text: string }

type HandleProps = HTMLAttributes<HTMLButtonElement> & { ref: (el: HTMLElement | null) => void }

/** One stop card that can be dragged by its handle (mouse, touch, or keyboard: Space, arrows, Space). */
function SortableStop({ id, children }: { id: string; children: (handle: HandleProps) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      data-stop={id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`card p-3 ${isDragging ? 'relative z-10 shadow-lg' : ''}`}
    >
      {children({ ref: setActivatorNodeRef, ...attributes, ...listeners })}
    </div>
  )
}

export function TripForm({ initialValues = EMPTY, submitLabel, onSubmit, serverError }: Props) {
  const {
    register,
    control,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<TripFormValues>({ resolver: zodResolver(tripSchema), defaultValues: initialValues })
  const { fields, append, remove, move } = useFieldArray({ control, name: 'stops' })
  const stops = useWatch({ control, name: 'stops' })
  const [startDate, endDate, startPoint, endPoint] = useWatch({ control, name: ['startDate', 'endDate', 'start', 'end'] })

  const [lookups, setLookups] = useState<Record<string, Lookup>>({})
  /** The stop whose "place by hand" map is open. Only one at a time. */
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  /** Stops whose day / note fields have been opened by hand. */
  const [detailsOpen, setDetailsOpen] = useState<Record<string, boolean>>({})
  /** Stops where "type my own" was chosen (a stop whose saved type is not ready-made counts too). */
  const [customType, setCustomType] = useState<Record<string, boolean>>({})
  // Read out by screen readers when stops are added, moved, removed or found on the map.
  const [announcement, setAnnouncement] = useState('')
  const list = useRef<HTMLFieldSetElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  // Where keyboard focus should go once the list has re-drawn after a move or a removal.
  const focusNext = useRef<(() => void) | null>(null)
  /** The stops' form ids in their current order. */
  const ids = useRef<string[]>([])

  const sensors = useSensors(
    // A small distance before a drag starts, so tapping the handle does nothing surprising.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  useEffect(() => {
    ids.current = fields.map((f) => f.id)
    focusNext.current?.()
    focusNext.current = null
  }, [fields])

  function stopLabel(i: number) {
    return getValues(`stops.${i}.name`).trim() || `Stop ${i + 1}`
  }

  function onAdd() {
    append({ ...EMPTY_STOP })
    setAnnouncement(`Stop ${fields.length + 1} added.`)
  }

  function onMove(from: number, to: number) {
    const label = stopLabel(from)
    const id = fields[from].id
    const direction = to < from ? 'up' : 'down'
    move(from, to)
    setAnnouncement(`${label} moved ${direction}, now stop ${to + 1} of ${fields.length}.`)
    // Keep focus on the stop that moved, so it can be moved again straight away.
    focusNext.current = () => {
      const row = list.current?.querySelector(`[data-stop="${id}"]`)
      const same = row?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]`)
      const other = row?.querySelector<HTMLButtonElement>(`[data-move="${direction === 'up' ? 'down' : 'up'}"]`)
      ;(same && !same.disabled ? same : other)?.focus()
    }
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = fields.findIndex((f) => f.id === active.id)
    const to = fields.findIndex((f) => f.id === over.id)
    if (from !== -1 && to !== -1) move(from, to)
  }

  function onRemove(i: number) {
    const label = stopLabel(i)
    if (pickerFor === fields[i].id) setPickerFor(null)
    remove(i)
    setAnnouncement(`${label} removed.`)
    focusNext.current = () => addButton.current?.focus()
  }

  /** Where a place lives in the form right now. Stops are looked up by id because they can be re-ordered. */
  function pathOf(key: string): PlacePath | null {
    if (key === 'start' || key === 'end') return key
    const index = ids.current.indexOf(key)
    return index === -1 ? null : `stops.${index}`
  }

  function placeLabel(key: string): string {
    if (key === 'start') return 'The start point'
    if (key === 'end') return 'The end point'
    const index = ids.current.indexOf(key)
    return index === -1 ? 'The stop' : stopLabel(index)
  }

  function setPin(path: PlacePath, lat: number | null, lng: number | null) {
    setValue(`${path}.lat`, lat, { shouldDirty: true })
    setValue(`${path}.lng`, lng, { shouldDirty: true })
  }

  async function onFind(key: string) {
    const before = pathOf(key)
    if (!before) return
    const name = getValues(`${before}.name`).trim()
    if (!name) {
      setLookups((l) => ({ ...l, [key]: { busy: false, ok: false, text: 'Type a name first, then find it on the map.' } }))
      return
    }
    setLookups((l) => ({ ...l, [key]: { busy: true } }))
    let result: Lookup
    try {
      // Stops are searched within the trip's location; the start and end may be somewhere else entirely.
      const place = await findPlace(name, key === 'start' || key === 'end' ? '' : getValues('location'))
      // The list may have been re-ordered while we waited, so look the place up again.
      const path = pathOf(key)
      if (!path) return
      if (place) {
        setPin(path, place.lat, place.lng)
        // Put a short, recognisable name in the box: the first two parts of what the map found.
        const short = shortPlaceName(place.label)
        if (short) setValue(`${path}.name`, short, { shouldDirty: true, shouldValidate: true })
        result = { busy: false, ok: true, text: `Found: ${short || name}` }
      } else {
        result = { busy: false, ok: false, text: `Could not find "${name}". Try a fuller name, or place it on the map by hand.` }
      }
    } catch (e) {
      result = { busy: false, ok: false, text: e instanceof Error ? e.message : 'The map search failed. Try again.' }
    }
    setLookups((l) => ({ ...l, [key]: result }))
    setAnnouncement(result.text)
  }

  function onPlaced(key: string, lat: number, lng: number) {
    const path = pathOf(key)
    if (!path) return
    setPin(path, lat, lng)
    setLookups((l) => ({ ...l, [key]: { busy: false, ok: true, text: 'Placed by hand.' } }))
    setAnnouncement(`${placeLabel(key)} placed on the map.`)
  }

  function onUnpin(key: string) {
    const path = pathOf(key)
    if (!path) return
    setPin(path, null, null)
    setLookups((l) => ({ ...l, [key]: { busy: false, ok: true, text: 'Taken off the map.' } }))
    setAnnouncement(`${placeLabel(key)} taken off the map.`)
  }

  const days = tripDays(startDate, endDate)
  // The route as it stands, for the preview map at the bottom.
  const route = buildRoute(startPoint, stops ?? [], endPoint)
  const mapPoints = route.points

  /** The "Find on map / Place by hand / Unpin" buttons and status line shared by the start, the end and every stop. */
  function mapControls(key: string, what: string, position: { lat: number; lng: number } | null, near: { lat: number; lng: number } | null, pickerLabel: string, extra?: ReactNode) {
    const lookup = lookups[key]
    const picking = pickerFor === key
    return (
      <>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={lookup?.busy} onClick={() => onFind(key)} aria-label={`Find ${what} on the map`} className="btn btn-sm btn-secondary">
            {lookup?.busy ? 'Searching...' : position ? 'Find again' : 'Find on map'}
          </button>
          <button
            type="button"
            aria-expanded={picking}
            onClick={() => setPickerFor(picking ? null : key)}
            aria-label={picking ? `Close the map for ${what}` : `Place ${what} by hand`}
            className="btn btn-sm btn-secondary"
          >
            {picking ? 'Close map' : position ? 'Adjust pin' : 'Place by hand'}
          </button>
          {position && (
            <button type="button" onClick={() => onUnpin(key)} aria-label={`Unpin ${what}`} className="btn btn-sm btn-secondary">
              Unpin
            </button>
          )}
          {extra}
        </div>
        <p className={`mt-2 text-sm ${lookup && !lookup.busy && !lookup.ok ? 'text-red-700' : 'text-stone-600'}`}>
          {lookup && !lookup.busy ? lookup.text : position ? 'On the map.' : 'Not on the map yet.'}
        </p>
        {picking && (
          <Suspense fallback={<Spinner />}>
            <PinPicker value={position} near={near} label={pickerLabel} onChange={(lat, lng) => onPlaced(key, lat, lng)} />
          </Suspense>
        )}
      </>
    )
  }

  const positionOf = (p: { lat: number | null; lng: number | null } | undefined) => (p?.lat != null && p?.lng != null ? { lat: p.lat, lng: p.lng } : null)
  const lastStopPosition = [...(stops ?? [])].reverse().map(positionOf).find(Boolean) ?? null

  function routePoint(key: 'start' | 'end') {
    const title = key === 'start' ? 'Start point' : 'End point'
    const what = key === 'start' ? 'the start point' : 'the end point'
    const value = key === 'start' ? startPoint : endPoint
    // Open the hand-placement map somewhere sensible: for the end, near the last stop or the start.
    const near = key === 'end' ? (lastStopPosition ?? positionOf(startPoint)) : null
    return (
      <div className="card p-3">
        <Field
          label={title}
          autoComplete="off"
          placeholder={key === 'start' ? 'Where the trip sets off from' : 'Where the trip finishes'}
          error={errors[key]?.name}
          {...register(`${key}.name`)}
        />
        {mapControls(key, what, positionOf(value), near, value?.name?.trim() || what)}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <Field label="Trip name" autoComplete="off" error={errors.name} {...register('name')} />
      <Field label="Location" autoComplete="off" error={errors.location} {...register('location')} />
      <div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date" type="date" error={errors.startDate} {...register('startDate')} />
          <Field label="End date" type="date" error={errors.endDate} {...register('endDate')} />
        </div>
        <p className="mt-1 text-sm text-stone-600">Dates are optional. Leave them empty to share a trip idea, and give each stop a day (Day 1, Day 2) instead.</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Route (optional)</legend>
        <p className="text-sm text-stone-600">Say where the trip starts and ends to see the whole route on the map, with your stops in between.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {routePoint('start')}
          {routePoint('end')}
        </div>
      </fieldset>

      <div>
        <label htmlFor="notes" className="block text-sm font-medium">
          Notes
        </label>
        <textarea
          id="notes"
          rows={4}
          aria-invalid={errors.notes ? true : undefined}
          aria-describedby={errors.notes ? 'notes-error' : undefined}
          className="input"
          {...register('notes')}
        />
        {errors.notes && (
          <p id="notes-error" className="mt-1 text-sm text-red-700">
            {errors.notes.message}
          </p>
        )}
      </div>

      <fieldset ref={list} className="space-y-2">
        <legend className="text-sm font-medium">Stop points</legend>
        {fields.length === 0 && <p className="text-sm text-stone-600">No stops yet.</p>}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
            {fields.map((field, i) => {
              const stop = stops?.[i]
              const position = positionOf(stop)
              const stopErrors = errors.stops?.[i]
              const hasDetails = !!(stop?.day || stop?.notes || stop?.photos?.length)
              const showDetails = detailsOpen[field.id] ?? (hasDetails || !!(stopErrors?.day || stopErrors?.notes))
              const typeValue = stop?.type ?? ''
              const typingOwn = customType[field.id] ?? (typeValue !== '' && !isPresetStopType(typeValue))
              // Open the hand-placement map near the last place before this one that has a position.
              const near = (stops ?? []).slice(0, i).reverse().map(positionOf).find(Boolean) ?? positionOf(startPoint)
              return (
                <SortableStop key={field.id} id={field.id}>
                  {(handle) => (
                    <>
                      <div className="mb-2 flex items-center gap-2">
                        <button type="button" {...handle} aria-label={`Drag to reorder stop ${i + 1}`} className="btn btn-sm btn-secondary cursor-grab touch-none px-2 text-stone-500">
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                            <circle cx="5" cy="3" r="1.5" /><circle cx="11" cy="3" r="1.5" /><circle cx="5" cy="8" r="1.5" /><circle cx="11" cy="8" r="1.5" /><circle cx="5" cy="13" r="1.5" /><circle cx="11" cy="13" r="1.5" />
                          </svg>
                        </button>
                        <button type="button" data-move="up" disabled={i === 0} onClick={() => onMove(i, i - 1)} aria-label={`Move stop ${i + 1} up`} className="btn btn-sm btn-secondary">
                          Up
                        </button>
                        <button type="button" data-move="down" disabled={i === fields.length - 1} onClick={() => onMove(i, i + 1)} aria-label={`Move stop ${i + 1} down`} className="btn btn-sm btn-secondary">
                          Down
                        </button>
                        <button type="button" onClick={() => onRemove(i)} aria-label={`Remove stop ${i + 1}`} className="btn btn-sm btn-danger ml-auto">
                          Remove
                        </button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                        <Field label={`Stop ${i + 1} name`} autoComplete="off" error={stopErrors?.name} {...register(`stops.${i}.name`)} />
                        <div>
                          <label htmlFor={`stops.${i}.type-choice`} className="block text-sm font-medium">
                            Type
                          </label>
                          <select
                            id={`stops.${i}.type-choice`}
                            className="input"
                            value={typingOwn ? CUSTOM : typeValue}
                            onChange={(e) => {
                              const own = e.target.value === CUSTOM
                              setCustomType((c) => ({ ...c, [field.id]: own }))
                              // Choosing "Type my own" empties the box ready for typing.
                              setValue(`stops.${i}.type`, own ? '' : e.target.value, { shouldDirty: true, shouldValidate: !own })
                            }}
                          >
                            {STOP_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {STOP_TYPE_LABELS[t]}
                              </option>
                            ))}
                            <option value={CUSTOM}>Type my own...</option>
                          </select>
                        </div>
                      </div>
                      {/* Always part of the form so the chosen type is saved; only shown for typing your own. */}
                      <div hidden={!typingOwn} className="mt-3">
                        <Field
                          label={`Your own type for stop ${i + 1}`}
                          autoComplete="off"
                          maxLength={STOP_TYPE_MAX}
                          placeholder="For example: Swimming, Viewpoint, Market"
                          error={stopErrors?.type}
                          {...register(`stops.${i}.type`)}
                        />
                      </div>

                      {mapControls(
                        field.id,
                        `stop ${i + 1}`,
                        position,
                        near,
                        stop?.name?.trim() || `stop ${i + 1}`,
                        <button
                          type="button"
                          aria-expanded={showDetails}
                          onClick={() => setDetailsOpen((d) => ({ ...d, [field.id]: !showDetails }))}
                          aria-label={`${showDetails ? 'Hide' : 'Show'} details for stop ${i + 1}`}
                          className="btn btn-sm btn-secondary"
                        >
                          {showDetails ? 'Hide details' : hasDetails ? 'Edit details' : 'Add details'}
                        </button>,
                      )}

                      {/* Kept in the page (just hidden) when closed, so what was typed is never lost. */}
                      <div hidden={!showDetails} className="mt-3 space-y-3 border-t border-stone-200 pt-3">
                        <div className="sm:max-w-xs">
                          <Field
                            label={`Day of stop ${i + 1}`}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={days ?? MAX_DAY}
                            placeholder="1"
                            hint={days ? `Day 1 to ${days} of the trip.` : 'Which day of the trip: 1 for Day 1, 2 for Day 2.'}
                            error={stopErrors?.day}
                            {...register(`stops.${i}.day`)}
                          />
                        </div>
                        <div>
                          <label htmlFor={`stops.${i}.notes`} className="block text-sm font-medium">
                            Note for stop {i + 1}
                          </label>
                          <textarea
                            id={`stops.${i}.notes`}
                            rows={2}
                            aria-invalid={stopErrors?.notes ? true : undefined}
                            aria-describedby={stopErrors?.notes ? `stops.${i}.notes-error` : undefined}
                            className="input"
                            {...register(`stops.${i}.notes`)}
                          />
                          {stopErrors?.notes && (
                            <p id={`stops.${i}.notes-error`} className="mt-1 text-sm text-red-700">
                              {stopErrors.notes.message}
                            </p>
                          )}
                        </div>
                        <StopPhotos what={`stop ${i + 1}`} photos={stop?.photos ?? []} onChange={(photos) => setValue(`stops.${i}.photos`, photos, { shouldDirty: true })} />
                      </div>
                    </>
                  )}
                </SortableStop>
              )
            })}
          </SortableContext>
        </DndContext>
        {errors.stops?.root && <p className="text-sm text-red-700">{errors.stops.root.message}</p>}
        <button ref={addButton} type="button" disabled={fields.length >= MAX_STOPS} onClick={onAdd} className="btn btn-sm bg-green-700 text-white hover:bg-green-800">
          Add stop
        </button>
        <p className="text-sm text-stone-600">
          &ldquo;Find on map&rdquo; looks the name up on OpenStreetMap and fills in a short name for the place; &ldquo;Place by hand&rdquo; lets you drop the pin yourself.
        </p>
      </fieldset>

      <section aria-labelledby="preview-h" className="space-y-2">
        <h2 id="preview-h" className="text-sm font-medium">
          Route so far
        </h2>
        {mapPoints.length === 0 ? (
          <p className="empty text-sm">The map appears here once the start, the end or a stop is on the map.</p>
        ) : (
          <>
            <Suspense fallback={<Spinner />}>
              <StopMap stops={mapPoints} label="Map of the route so far" />
            </Suspense>
            <p data-route-summary className="text-sm text-stone-600">
              {route.placed} of {route.places} {route.places === 1 ? 'place' : 'places'} on the map.
              {mapPoints.length > 1 && (
                <>
                  {' '}
                  About <strong>{formatKm(route.totalKm)}</strong> in total, in straight lines ({mapPoints.length - 1} {mapPoints.length === 2 ? 'leg' : 'legs'}). Roads will be longer.
                </>
              )}
            </p>
          </>
        )}
      </section>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" {...register('isPublic')} />
        Make this trip public (visible to everyone on Explore)
      </label>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {serverError && (
        <div role="alert" className="text-sm text-red-700">
          {serverError}
        </div>
      )}
      <button disabled={isSubmitting} className="btn btn-primary w-full sm:w-auto">
        {isSubmitting ? 'Saving...' : submitLabel}
      </button>
    </form>
  )
}
