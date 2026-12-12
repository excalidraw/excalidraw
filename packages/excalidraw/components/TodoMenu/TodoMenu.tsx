import clsx from "clsx";
import { useId, useMemo, useRef, useState } from "react";

import { STROKE_WIDTH, viewportCoordsToSceneCoords } from "@excalidraw/common";
import {
  fixBindingsAfterDeletion,
  isBoundToContainer,
  isTextElement,
  newElementWith,
  newTextElement,
  redrawTextBoundingBox,
  refreshTextDimensions,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { t } from "../../i18n";
import {
  useApp,
  useExcalidrawElements,
  useExcalidrawSetAppState,
} from "../App.context";
import { PlusIcon, TodoIcon, TrashIcon } from "../icons";

import { getTodoItems, toggleTodoText, type TodoItem } from "./todoUtils";

import "./TodoMenu.scss";

type TodoFilter = "all" | "active" | "completed";

type TodoItemRowProps = {
  item: TodoItem;
  disabled: boolean;
  onToggle: (item: TodoItem, checked: boolean) => void;
  onLocate: (item: TodoItem) => void;
  onDelete: (item: TodoItem) => void;
};

const TodoItemRow = ({
  item,
  disabled,
  onToggle,
  onLocate,
  onDelete,
}: TodoItemRowProps) => {
  const checkboxId = useId();
  const label = item.label || t("todo.untitled");

  return (
    <div
      className={clsx("todo-menu__item", {
        "todo-menu__item--completed": item.checked,
      })}
    >
      <label className="todo-menu__checkbox" htmlFor={checkboxId}>
        <input
          id={checkboxId}
          type="checkbox"
          checked={item.checked}
          disabled={disabled}
          onChange={(event) => onToggle(item, event.target.checked)}
        />
        <span className="visually-hidden">{label}</span>
      </label>
      <button
        type="button"
        className="todo-menu__locate"
        title={t("todo.locate")}
        onClick={() => onLocate(item)}
      >
        {label}
      </button>
      <button
        type="button"
        className="todo-menu__delete"
        title={t("todo.delete")}
        aria-label={`${t("todo.delete")} ${label}`}
        disabled={disabled}
        onClick={() => onDelete(item)}
      >
        {TrashIcon}
      </button>
    </div>
  );
};

export const TodoMenu = () => {
  const app = useApp();
  const elements = useExcalidrawElements();
  const setAppState = useExcalidrawSetAppState();
  const addTaskId = useId();
  const addInputRef = useRef<HTMLInputElement>(null);
  const [newTask, setNewTask] = useState("");
  const [filter, setFilter] = useState<TodoFilter>("all");

  const todos = useMemo(() => getTodoItems(elements), [elements]);
  const activeTodos = todos.filter((item) => !item.checked);
  const completedTodos = todos.filter((item) => item.checked);
  const elementsMap = app.scene.getNonDeletedElementsMap();
  const readOnly = app.state.viewModeEnabled;

  const isItemDisabled = (item: TodoItem) => {
    const container = item.element.containerId
      ? elementsMap.get(item.element.containerId)
      : null;
    return readOnly || item.element.locked || !!container?.locked;
  };

  const handleToggle = (item: TodoItem, checked: boolean) => {
    const element = elementsMap.get(item.element.id);
    if (!element || !isTextElement(element) || isItemDisabled(item)) {
      return;
    }

    const originalText = toggleTodoText(element.originalText, checked);
    const container = app.scene.getContainerElement(element);

    if (container) {
      app.scene.mutateElement(element, { originalText });
      redrawTextBoundingBox(
        element,
        container,
        app.scene,
        app.renderEnvironment,
      );
    } else {
      app.scene.mutateElement(element, {
        originalText,
        ...refreshTextDimensions(
          element,
          null,
          elementsMap,
          originalText,
          undefined,
          app.renderEnvironment,
        ),
      });
    }

    app.syncActionResult({
      // Supply a fresh elements array so LayerUI's memoized props update too.
      elements: [...app.scene.getElementsIncludingDeleted()],
      appState: { ...app.state },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    // A toggle can remove the focused row from the active/completed filter.
    if (filter !== "all") {
      addInputRef.current?.focus();
    }
  };

  const handleLocate = (item: TodoItem) => {
    const element = elementsMap.get(item.element.id);
    if (!element || !isTextElement(element)) {
      return;
    }

    setAppState({
      selectedElementIds: { [element.containerId || element.id]: true },
      selectedGroupIds: {},
      editingTextElement: null,
    });
    app.viewport.setViewport({
      target: element,
      fit: "scale-down",
      animation: { duration: 300 },
      offsets: { ui: true },
    });
  };

  const handleDelete = (item: TodoItem) => {
    const element = elementsMap.get(item.element.id);
    if (!element || !isTextElement(element) || isItemDisabled(item)) {
      return;
    }

    // Deleting a bound label follows normal canvas deletion semantics and
    // deletes its container as well. Bindings are repaired in the same action.
    const deletedIds = new Set([element.id]);
    if (element.containerId) {
      deletedIds.add(element.containerId);
    }

    const deletedElements: ExcalidrawElement[] = [];
    const nextElements = app.scene.getElementsIncludingDeleted().map((el) => {
      const shouldDelete =
        deletedIds.has(el.id) ||
        (isBoundToContainer(el) && deletedIds.has(el.containerId));
      if (shouldDelete && !el.isDeleted) {
        const deleted = newElementWith(el, { isDeleted: true });
        deletedElements.push(deleted);
        return deleted;
      }
      return el;
    });

    fixBindingsAfterDeletion(nextElements, deletedElements);
    app.syncActionResult({
      elements: nextElements,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setAppState({
      selectedElementIds: {},
      selectedGroupIds: {},
      editingTextElement: null,
    });
    addInputRef.current?.focus();
  };

  const handleAdd = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const label = newTask.trim();
    if (!label || readOnly) {
      return;
    }

    const previousTodo = todos[todos.length - 1]?.element;
    const viewportCenter = viewportCoordsToSceneCoords(
      {
        clientX: app.state.width / 2 + app.state.offsetLeft,
        clientY: app.state.height / 2 + app.state.offsetTop,
      },
      app.state,
    );
    const element = newTextElement({
      x: previousTodo ? previousTodo.x : viewportCenter.x,
      y: previousTodo
        ? previousTodo.y + previousTodo.height + 16
        : viewportCenter.y,
      text: `[ ] ${label}`,
      strokeColor: app.state.currentItemStrokeColor,
      backgroundColor: app.state.currentItemBackgroundColor,
      fillStyle: app.state.currentItemFillStyle,
      strokeWidth: STROKE_WIDTH[app.state.currentItemStrokeWidthKey],
      strokeStyle: app.state.currentItemStrokeStyle,
      roughness: app.state.currentItemRoughness,
      opacity: app.state.currentItemOpacity,
      fontSize: app.state.currentItemFontSize,
      fontFamily: app.state.currentItemFontFamily,
      textAlign: app.state.currentItemTextAlign,
      renderEnvironment: app.renderEnvironment,
    });

    app.syncActionResult({
      elements: [...app.scene.getElementsIncludingDeleted(), element],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    app.fonts.onElementsInserted([element]);
    setAppState({
      selectedElementIds: { [element.id]: true },
      selectedGroupIds: {},
      editingTextElement: null,
    });
    setNewTask("");
    app.viewport.setViewport({
      target: element,
      fit: "scale-down",
      animation: { duration: 300 },
      offsets: { ui: true },
    });
  };

  const renderItems = (items: TodoItem[]) =>
    items.map((item) => (
      <TodoItemRow
        key={item.element.id}
        item={item}
        disabled={isItemDisabled(item)}
        onToggle={handleToggle}
        onLocate={handleLocate}
        onDelete={handleDelete}
      />
    ));

  const visibleTodos =
    filter === "active"
      ? activeTodos
      : filter === "completed"
      ? completedTodos
      : todos;

  return (
    <div className="todo-menu">
      <header className="todo-menu__titlebar">
        <h2>{t("todo.title")}</h2>
        <span>{t("todo.remaining", { count: activeTodos.length })}</span>
      </header>

      <form className="todo-menu__composer" onSubmit={handleAdd}>
        <label className="visually-hidden" htmlFor={addTaskId}>
          {t("todo.addTask")}
        </label>
        <span className="todo-menu__composer-icon" aria-hidden="true">
          {PlusIcon}
        </span>
        <input
          ref={addInputRef}
          id={addTaskId}
          value={newTask}
          placeholder={t("todo.addTask")}
          autoComplete="off"
          disabled={readOnly}
          onChange={(event) => setNewTask(event.target.value)}
        />
        <button
          type="submit"
          className="excalidraw-button todo-menu__add"
          aria-label={t("todo.createTask")}
          title={t("todo.createTask")}
          disabled={readOnly || !newTask.trim()}
        >
          {PlusIcon}
        </button>
      </form>

      <div
        className="todo-menu__filters"
        role="group"
        aria-label={t("todo.title")}
      >
        {(["all", "active", "completed"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={clsx("excalidraw-button", {
              selected: filter === value,
            })}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {t(`todo.${value}`)}
          </button>
        ))}
      </div>

      <div className="todo-menu__items">
        {todos.length === 0 ? (
          <div className="todo-menu__empty">
            <span aria-hidden="true">{TodoIcon}</span>
            <h3>{t("todo.emptyTitle")}</h3>
            <p>{t("todo.emptyHint")}</p>
          </div>
        ) : visibleTodos.length === 0 ? (
          <p className="todo-menu__no-results">{t("todo.noResults")}</p>
        ) : filter === "all" ? (
          <>
            {activeTodos.length > 0 && (
              <section className="todo-menu__section">
                <h3>
                  {t("todo.active")} <span>{activeTodos.length}</span>
                </h3>
                {renderItems(activeTodos)}
              </section>
            )}
            {completedTodos.length > 0 && (
              <section className="todo-menu__section">
                <h3>
                  {t("todo.completed")} <span>{completedTodos.length}</span>
                </h3>
                {renderItems(completedTodos)}
              </section>
            )}
          </>
        ) : (
          <section className="todo-menu__section">
            {renderItems(visibleTodos)}
          </section>
        )}
      </div>

      <footer className="todo-menu__hint">{t("todo.canvasHint")}</footer>
    </div>
  );
};
