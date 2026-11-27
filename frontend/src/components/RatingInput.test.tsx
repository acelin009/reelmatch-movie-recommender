import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RatingInput } from "./RatingInput";

describe("RatingInput", () => {
  it("exposes slider semantics and the current value", () => {
    render(<RatingInput value={3.5} onChange={() => {}} label="Rate Heat" />);
    const s = screen.getByRole("slider", { name: "Rate Heat" });
    expect(s).toHaveAttribute("aria-valuenow", "3.5");
    expect(s).toHaveAttribute("aria-valuetext", "3.5 out of 5 stars");
  });
  it("says 'Not rated' when empty", () => {
    render(<RatingInput value={null} onChange={() => {}} label="Rate" />);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Not rated");
  });
  it("supports the keyboard: arrows step by half a star, digits jump, Delete clears", async () => {
    const onChange = vi.fn();
    render(<RatingInput value={3} onChange={onChange} label="Rate" />);
    const s = screen.getByRole("slider");
    s.focus();
    await userEvent.keyboard("{ArrowRight}"); expect(onChange).toHaveBeenLastCalledWith(3.5);
    await userEvent.keyboard("{ArrowLeft}"); expect(onChange).toHaveBeenLastCalledWith(2.5);
    await userEvent.keyboard("5"); expect(onChange).toHaveBeenLastCalledWith(5);
    await userEvent.keyboard("{Delete}"); expect(onChange).toHaveBeenLastCalledWith(null);
  });
  it("clamps at five stars and clears when stepping below half a star", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<RatingInput value={5} onChange={onChange} label="Rate" />);
    screen.getByRole("slider").focus();
    await userEvent.keyboard("{ArrowRight}"); expect(onChange).toHaveBeenLastCalledWith(5);
    rerender(<RatingInput value={0.5} onChange={onChange} label="Rate" />);
    await userEvent.keyboard("{ArrowLeft}"); expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
