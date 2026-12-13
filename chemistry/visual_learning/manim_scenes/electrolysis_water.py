"""Approved scene: electrolysis of water (steps as in templates.ELECTROLYSIS_WATER). Text only, no LaTeX."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from manim import BLUE_E, DOWN, GREY_B, LEFT, RIGHT, UP, WHITE, YELLOW, Circle, Create, FadeIn, Line, MoveAlongPath, Rectangle, Text, VGroup, Write, linear  # noqa: E402

from _steps import StepScene  # noqa: E402


class ElectrolysisOfWater(StepScene):
    def construct(self):
        self.step("apparatus")
        beaker = Rectangle(width=6, height=3, color=GREY_B).shift(DOWN * 1)
        water = Rectangle(width=5.9, height=2.5, fill_color=BLUE_E, fill_opacity=0.5, stroke_width=0).shift(DOWN * 1.25)
        cathode = Rectangle(width=0.25, height=2.4, fill_color=GREY_B, fill_opacity=1).shift(LEFT * 1.8 + DOWN * 0.8)
        anode = Rectangle(width=0.25, height=2.4, fill_color=GREY_B, fill_opacity=1).shift(RIGHT * 1.8 + DOWN * 0.8)
        neg = Rectangle(width=0.12, height=0.5, fill_color=WHITE, fill_opacity=1).move_to(UP * 2.6 + LEFT * 0.2)
        pos = Rectangle(width=0.05, height=0.9, fill_color=WHITE, fill_opacity=1).move_to(UP * 2.6 + RIGHT * 0.2)
        w1 = VGroup(Line(LEFT * 0.26 + UP * 2.6, LEFT * 1.8 + UP * 2.6), Line(LEFT * 1.8 + UP * 2.6, LEFT * 1.8 + UP * 0.4))
        w2 = VGroup(Line(RIGHT * 0.26 + UP * 2.6, RIGHT * 1.8 + UP * 2.6), Line(RIGHT * 1.8 + UP * 2.6, RIGHT * 1.8 + UP * 0.4))
        labels = VGroup(Text("Cathode (−)", font_size=24).next_to(beaker, DOWN).shift(LEFT * 1.8), Text("Anode (+)", font_size=24).next_to(beaker, DOWN).shift(RIGHT * 1.8))
        self.play(Create(beaker), FadeIn(water), FadeIn(cathode, anode, neg, pos), Create(w1), Create(w2), Write(labels), run_time=2.5)
        self.wait(1)

        self.step("power_on")
        self.play(w1.animate.set_color(YELLOW), w2.animate.set_color(YELLOW), run_time=0.8)
        e1 = Circle(radius=0.07, color=YELLOW, fill_opacity=1)
        path = Line(LEFT * 0.26 + UP * 2.6, LEFT * 1.8 + UP * 2.6)
        self.play(MoveAlongPath(e1, path), run_time=1.5, rate_func=linear)
        self.play(FadeIn(Text("electrons flow", font_size=22).shift(UP * 3.2)), run_time=0.7)
        self.wait(0.5)

        def bubbles(x, n):
            return VGroup(*[Circle(radius=0.06 + 0.03 * (i % 3), color=WHITE).move_to([x + 0.15 * ((i % 3) - 1), -1.9 + 0.3 * (i % 5), 0]) for i in range(n)])

        self.step("cathode")
        b1 = bubbles(-1.8, 10)
        self.play(FadeIn(b1, shift=UP * 0.5), run_time=1.5)
        self.play(b1.animate.shift(UP * 1.2), FadeIn(Text("H2", font_size=30).move_to(LEFT * 1.0 + DOWN * 0.4)), run_time=1.5)

        self.step("anode")
        b2 = bubbles(1.8, 5)
        self.play(FadeIn(b2, shift=UP * 0.5), run_time=1.5)
        self.play(b2.animate.shift(UP * 1.2), FadeIn(Text("O2", font_size=30).move_to(RIGHT * 1.0 + DOWN * 0.4)), run_time=1.5)

        self.step("ratio")
        t1 = Rectangle(width=0.6, height=1.2, fill_color=WHITE, fill_opacity=0.35).move_to(LEFT * 1.8 + UP * 0.9)
        t2 = Rectangle(width=0.6, height=0.6, fill_color=WHITE, fill_opacity=0.35).move_to(RIGHT * 1.8 + UP * 1.2)
        self.play(FadeIn(t1), FadeIn(t2), run_time=1.5)
        self.play(Write(Text("2 volumes : 1 volume", font_size=26).shift(UP * 1.9)), run_time=1.2)
        self.wait(0.8)

        self.step("equation")
        self.play(Write(Text("2H₂O → 2H₂ + O₂", font_size=40).shift(DOWN * 3.3)), run_time=1.5)
        self.wait(1.5)
